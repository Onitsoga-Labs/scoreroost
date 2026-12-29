import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PushPage, Rewards } from "../worker/contract";
import { type Element, all, mount, one, settle, viewOf, words } from "./hooks";

/* The pages of push, and what rings in the forms for messages, pressed and drawn without a browser. The server is made up: each test says what it answers. */

let app: any;
let params: Record<string, string> = {};
let view = ""; // The view of the page that is open.
let drawn = false; // Whether React draws the page to HTML, with its own hooks. Else the hooks of test/hooks.ts run it.
let answers: Record<string, unknown>;
const go = vi.fn();
const tell = vi.fn();
vi.mock("react", async (original) => {
  const real = await original<Record<string, any>>();
  const { hooks } = await import("./hooks");
  const both = Object.fromEntries(Object.entries(hooks).map(([name, stand]) => [name, (...given: unknown[]) => (drawn ? real[name] : (stand as (...all: unknown[]) => unknown))(...given)]));
  return { ...real, ...both };
});
vi.mock("react-router", async (original) => ({ ...(await original<object>()), useParams: () => params, useNavigate: () => go, useSearchParams: () => [new URLSearchParams(), () => {}], useLocation: () => ({ hash: "", key: "one", pathname: `/app/a1/push${view && `/${view}`}`, search: "" }) }));
vi.mock("../src/app", () => ({ Words: ({ children }: { children: string }) => children, useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }) }));
vi.mock("../src/shell", () => ({ useApps: () => ({ data: { apps: [], workspaces: [{ id: "w", role: "owner" }] }, reload: async () => {} }), useStudio: () => ({}), useMe: () => ({}) }));
vi.mock("../src/tell", async (original) => ({ ...(await original<object>()), tell }));
vi.mock("../src/api", async (original) => {
  const real = await original<Record<string, any>>();
  return { ...real, useData: (path: string | null, ...rest: unknown[]) => (drawn ? { reload: async () => {}, ...(path && path in answers ? { data: answers[path] } : {}) } : real.useData(path, ...rest)) };
});

let pages: Record<string, any>;
beforeAll(async () => {
  const files = import.meta.glob<Record<string, any>>("../src/{push,push-keys,message-forms,messages}.tsx");
  pages = Object.assign({}, ...(await Promise.all(Object.values(files).map((read) => read()))));
});

const PUSH = { quiet: { from: "21:00", to: "10:00" }, a_day: 2, awaited_a_day: 10, news_a_day: 1, web: false, web_open: null };
const SETUP = { messages: { inbox_days: 12, push: PUSH }, templates: [], languages: ["en"], streaks: [], goals: [], counters: [], currencies: [], items: [], bundles: [], segments: [], rules: [], leagues: [] } as unknown as Rewards;
const OFF = { ...SETUP, messages: { inbox_days: 12, push: null } };
const NONE: PushPage = { on: false, keys: [], days: [] };
const PAGE: PushPage = { on: true, keys: [{ channel: "apns", names: ["com.example.game"], wrong: null }], days: [] };
const day = (more: object = {}) => ({ day: new Date().toISOString().slice(0, 10), kind: "goal.done", sent: 4, failed: 1, dropped: 2, opened: 3, ...more });

type Call = { url: string; method: string; body: any };
let calls: Call[];
let answer: (call: Call) => unknown;
const views: { end: () => void }[] = [];
const show = <T>(run: () => T) => {
  const view = mount(run);
  views.push(view);
  return view;
};
const inside = (element: Element) => show<any>(() => element.type(element.props));
const input = (tree: unknown, label: string) => all(tree, ({ props }) => props.label === label)[0]!.props;
const sent = () => calls.filter(({ method }) => method !== "GET");

beforeEach(() => {
  app = { id: "a1", name: "Nest", status: "live", test_of: null, for_children: false, workspace: { id: "w", name: "Night Owl" }, may: { boards: true, manage: true, clear: true, messages: true }, boards: [] };
  [params, drawn, answers, calls, view] = [{}, false, {}, [], ""];
  tell.mockClear();
  go.mockClear();
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {}, getElementById: () => null, activeElement: null });
  vi.stubGlobal("fetch", async (url: string, init: { method: string; body?: string }) => {
    const call = { url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const said = await answer(call);
    return said instanceof Response ? said : Response.json(said);
  });
});
afterEach(() => {
  for (const view of views.splice(0)) view.end();
  vi.unstubAllGlobals();
});
const draw = (what: string, data: Record<string, unknown>, props: object = {}) => {
  [drawn, answers] = [true, data];
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(pages[what], props))).replaceAll("&#x27;", "'");
};
const drawPush = (setup: object, page: object, open = "") => ((view = open), draw("Push", { "/api/apps/a1/setup": setup, "/api/apps/a1/push": page }));
/** A part of the page Push, run by itself. */
const part = async (name: string, setup: object = SETUP, page: object = PAGE) => {
  answer = ({ method, url }) => (method === "GET" ? (url.endsWith("/setup") ? setup : page) : { saved: true });
  const open = show(() => pages.Push());
  await settle();
  const { from, children } = one(open.out, "Loaded").props;
  const tree = children(from.data);
  // While push is on, the test and the settings are views of their own.
  return inside(one(all(tree, ({ type }) => type?.name === "Views").length ? viewOf(tree, name === "Try" ? "test" : "settings") : tree, name));
};
const submit = (tree: unknown) => one(tree, "form").props.onSubmit({ preventDefault: () => {} });

describe("the page Push", () => {
  it("starts with one switch and both questions for players", () => {
    const html = drawPush(OFF, NONE);
    expect(html).toContain("Push is off");
    expect(html).toContain("Steam has no push");
    expect(html.match(/role="switch"/g)).toHaveLength(1);
    expect(html.match(/Ask players first|Ask once more for news/g)).toEqual(["Ask players first", "Ask once more for news"]);
    expect(html).not.toMatch(/<form|What rang|Ring your own/);
    expect(draw("Push", {})).not.toContain("Push is off"); // Still loading.
  });

  it("needs messages first, and stays off in an app for children", () => {
    const html = drawPush({ ...OFF, messages: null }, NONE);
    expect(html).toContain("turn those on first");
    expect(html.match(/<input[^>]*role="switch"[^>]*>/)![0]).toContain("disabled");
    app.for_children = true;
    const closed = drawPush(OFF, NONE);
    expect(closed).toContain("made for children");
    expect(closed).not.toContain("Ask players first");
    expect(closed.match(/<input[^>]*role="switch"[^>]*>/)![0]).toContain("disabled");
  });

  it("shows a viewer everything, and nothing to change", () => {
    app.may = { boards: false, manage: false, clear: false, messages: false };
    const seen = { ...PAGE, days: [day()] };
    const html = drawPush(SETUP, seen) + drawPush(SETUP, seen, "settings");
    for (const text of ["com.example.game", "21:00 to 10:00", "An achievement is done", "Held back"]) expect(html, text).toContain(text);
    expect(html).not.toMatch(/<form|Send a test|Keys of the studio|See the texts/);
    expect(html.match(/<input[^>]*role="switch"[^>]*>/)![0]).toContain("disabled");
    expect(drawPush(SETUP, seen, "test")).toContain("No page here");
    expect(drawPush(OFF, NONE)).toContain("An owner or an admin of Night Owl can turn it on.");
  });

  it("lists what is left to do, and nothing when all is there", () => {
    const place = { id: "a1", workspace: { id: "w" } };
    const left = (page: object, push: object = {}, templates: object[] = [{ off: false, to: ["push"] }]) => pages.leftToDo({ messages: { inbox_days: 12, push: { ...PUSH, ...push } }, templates }, { ...PAGE, ...page }, place).map(({ says }: { says: string }) => says).join(" | ");
    expect(left({})).toBe("");
    expect(left({ keys: [] })).toMatch(/^Nothing can ring yet[^|]*$/);
    expect(left({ keys: [{ channel: "fcm", names: [], wrong: "403" }] })).toMatch(/^Google refuses this key[^|]*$/);
    expect(left({ keys: [{ channel: "apns", names: [], wrong: "TooManyProviderTokenUpdates" }] })).toContain("20 minutes");
    expect(left({}, { web: true })).toContain("first page of your website");
    expect(left({}, {}, [{ off: true, to: ["push"] }, { off: false }])).toContain("No text rings");
    expect(pages.leftToDo(OFF, PAGE, place)).toEqual([]);
  });

  it("adds up what rang by kind and by day", () => {
    const days = [day({ day: "2026-12-01" }), day({ day: "2026-12-02" }), day({ day: "2026-12-02", kind: "news", sent: 90, failed: 0, dropped: 0, opened: 0 })];
    expect(pages.byKind(days)).toEqual([{ kind: "news", sent: 90, opened: 0, failed: 0, dropped: 0 }, { kind: "goal.done", sent: 8, opened: 6, failed: 2, dropped: 4 }]);
    const bars = pages.byDay(days, Date.parse("2026-12-02T12:00:00Z"));
    expect(bars).toHaveLength(30);
    expect(bars.slice(-3).map(({ name, value, part }: any) => [name, value, part])).toEqual([["2026-11-30", 0, 0], ["2026-12-01", 5, 4], ["2026-12-02", 95, 94]]);
    expect(drawPush(SETUP, PAGE)).toContain("Nothing rang yet");
  });

  it("turns on at once with the days of the inbox, and off only after a question", async () => {
    const off = await part("Settings", OFF, NONE);
    one(off.out, "Turn").props.onChange(true);
    await settle();
    expect(sent()).toMatchObject([{ url: "/api/apps/a1/setup", body: { messages: { inbox_days: 12, push: {} }, check: false } }]);
    calls = [];
    const on = await part("Settings");
    one(on.out, "Turn").props.onChange(false);
    await settle();
    expect(sent()).toEqual([]);
    const ask = one(on.out, "Ask").props;
    expect(words(ask.children)).toContain("devices are deleted");
    ask.onYes();
    await settle();
    expect(sent()).toMatchObject([{ body: { messages: { inbox_days: 12, push: null } } }]);
  });

  it("saves every setting, and no quiet hours that can't be", async () => {
    const save = vi.fn();
    const now = { ...PUSH };
    const settings = await part("Settings");
    const how = one(settings.out, "How");
    const form = show<any>(() => how.type({ now, save: { act: save, button: {}, clear: () => {} } }));
    submit(form.out);
    expect(save).not.toHaveBeenCalled(); // Nothing changed.
    input(form.out, "To").onChange("21:00");
    await settle();
    expect(input(form.out, "To").wrong).toContain("two different times");
    submit(form.out);
    expect(save).not.toHaveBeenCalled();
    input(form.out, "To").onChange("08:00");
    input(form.out, "Ring in browsers too").onChange(true);
    input(form.out, "News with push in a day").onChange("2");
    await settle();
    input(form.out, "Page that a press opens").onChange("http://game.example");
    await settle();
    expect(input(form.out, "Page that a press opens").wrong).toContain("whole address");
    input(form.out, "Page that a press opens").onChange("https://game.example/play");
    await settle();
    submit(form.out);
    // Only what was changed: the rest is read again, so that a change of somebody else stays.
    expect(save).toHaveBeenCalledWith({ quiet: { from: "21:00", to: "08:00" }, news_a_day: 2, web: true, web_open: "https://game.example/play" });
    input(form.out, "Nothing rings at night").onChange(false);
    await settle();
    submit(form.out);
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ quiet: null }));
  });

  it("reads the settings by no clock, and saves a change over what somebody else set", async () => {
    vi.useFakeTimers();
    try {
      let a_day = 2;
      answer = ({ method, url }) => (method === "GET" ? (url.endsWith("/setup") ? { ...SETUP, messages: { inbox_days: 12, push: { ...PUSH, a_day } } } : PAGE) : { saved: true });
      const open = show(() => pages.Push());
      await vi.advanceTimersByTimeAsync(10);
      const { from, children } = one(open.out, "Loaded").props;
      const settings = inside(one(viewOf(children(from.data), "settings"), "Settings"));
      const how = one(settings.out, "How");
      const form = show<any>(() => how.type(how.props));
      input(form.out, "News with push in a day").onChange("3");
      a_day = 5; // A teammate, meanwhile.
      await vi.advanceTimersByTimeAsync(120_000);
      expect(calls.filter(({ url }) => url.endsWith("/setup"))).toHaveLength(1);
      expect(input(form.out, "News with push in a day").value).toBe("3");
      submit(form.out);
      await vi.advanceTimersByTimeAsync(10);
      expect(sent()[0]!.body.messages).toEqual({ inbox_days: 12, push: { ...PUSH, a_day: 5, news_a_day: 3 } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks before it rings a device, and says what became of each", async () => {
    const test = await part("Try");
    input(test.out, "Your player id").onChange("a b");
    await settle();
    expect(input(test.out, "Your player id").wrong).toBeTruthy();
    submit(test.out);
    input(test.out, "Your player id").onChange("u_1");
    await settle();
    submit(test.out);
    await settle();
    expect(sent()).toEqual([]);
    answer = () => ({ results: [{ id: "d1", channel: "fcm", status: 200, reason: "sent" }, { id: "d2", channel: "apns", status: 400, reason: "BadDeviceToken" }, { id: "d3", channel: "web", status: 410, reason: "410" }, { id: "d4", channel: "fcm", status: 418, reason: "418" }] });
    one(test.out, "Ask").props.onYes();
    await settle();
    expect(sent()).toMatchObject([{ url: "/api/apps/a1/push/test", body: { player: "u_1" } }]);
    const said = words(test.out);
    for (const text of ["only that shows if it rang", "sandbox: true", "This address is over", "refused with 418"]) expect(said, text).toContain(text);
    // The channel on Android. It starts with the one of the first text that rings.
    input(test.out, "Group (optional)").onChange("no spaces");
    await settle();
    expect(input(test.out, "Group (optional)").wrong).toBeTruthy();
    input(test.out, "Group (optional)").onChange("turns");
    await settle();
    answer = () => ({ results: [] });
    submit(test.out);
    await settle();
    one(test.out, "Ask").props.onYes();
    await settle();
    expect(words(test.out)).toContain("Nothing rang.");
    expect(sent().at(-1)!.body).toEqual({ player: "u_1", group: "turns" });
    const text = (group: string | null, to: string[], off = false) => ({ group, to, off });
    expect(pages.groupsOf({ templates: [text(null, ["push"]), text("inbox", ["inbox"]), text("old", ["push"], true), text("turns", ["push"]), text("turns", ["inbox", "push"])] } as any)).toEqual(["turns"]);
  });
});

describe("the keys of a studio", () => {
  const KEYS = [{ id: "k1", kind: "apns", app: null, ids: { key_id: "ABCDE12345", team: "TEAM123456", bundles: ["com.example.game"] }, wrong: "InvalidProviderToken", created: 1 }, { id: "k2", kind: "google_purchases", app: "a1", ids: { package: "com.example.game" }, wrong: null, created: 1 }];
  const AT = "/api/studios/w";

  it("shows the ones for push without the key, and who may only clear can remove one", () => {
    const html = draw("PushKeys", { [`${AT}/outside-keys`]: { keys: KEYS } }, { at: AT, may: { manage: false } });
    expect(html).toContain("ABCDE12345");
    expect(html).toContain("Apple refuses this key");
    expect(html).toContain("Remove");
    expect(html).not.toMatch(/<form|google_purchases/);
  });

  it("adds a key only when all of it is there, and empties the fields", async () => {
    answer = ({ method }) => (method === "GET" ? { keys: [] } : { id: "k3" });
    const view = show<any>(() => pages.PushKeys({ at: AT, may: { manage: true } }));
    await settle();
    const { from, children } = one(view.out, "Loaded").props;
    const drawn = children(from.data);
    const apple = inside(one(drawn, "AppleForm"));
    const type = async (label: string, to: string) => (input(apple.out, label).onChange(to), await settle());
    await type("Key ID", "ABCDE12345");
    await type("Team ID", "TEAM123456");
    await type("Bundle IDs of your apps", "com.example.game\ncom.example.other");
    await type("Key file (.p8)", "MIGTAgEA");
    expect(input(apple.out, "Key file (.p8)").wrong).toContain("not the whole file");
    submit(apple.out);
    await settle();
    expect(sent()).toEqual([]);
    const file = ["-----BEGIN MADE UP-----", "abcd", "-----END MADE UP-----"].join(""); // A field of one line drops the breaks.
    await type("Key file (.p8)", file);
    submit(apple.out);
    await settle();
    expect(sent()).toEqual([{ url: `${AT}/outside-keys`, method: "POST", body: { kind: "apns", key_id: "ABCDE12345", team: "TEAM123456", bundles: ["com.example.game", "com.example.other"], key: file } }]);
    expect(input(apple.out, "Key file (.p8)").value).toBe("");
    calls = [];
    const firebase = inside(one(drawn, "FirebaseForm"));
    const label = "Key file of the service account (.json)";
    input(firebase.out, label).onChange('{"type":"other"}');
    await settle();
    expect(input(firebase.out, label).wrong).toBeTruthy();
    input(firebase.out, label).onChange('{"type":"service_account"}');
    await settle();
    submit(firebase.out);
    await settle();
    expect(sent()).toMatchObject([{ body: { kind: "fcm", file: '{"type":"service_account"}' } }]);
  });

  it("asks before it removes one", async () => {
    answer = () => ({ keys: KEYS });
    const view = show<any>(() => pages.PushKeys({ at: AT, may: { manage: true } }));
    await settle();
    const { from, children } = one(view.out, "Loaded").props;
    all(children(from.data), ({ props }) => props.kind === "apns")[0]!.props.onRemove(KEYS[0]);
    await settle();
    expect(sent()).toEqual([]);
    one(view.out, "Ask").props.onYes();
    await settle();
    expect(sent()).toMatchObject([{ method: "DELETE", body: { id: "k1" } }]);
  });
});

describe("the forms for messages", () => {
  const soon = (days: number) => `${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 16)}:00.000Z`;
  const news = (more: object = {}) => ({ id: 7, state: "live", shown: true, template: null, segment: null, from: "signed_in", sent: 0, failed: 0, opened: 0, taken: 0, starts: soon(-1), ends: soon(3), created: soon(-1), push: null, message: { title: "Snow", text: "It snows.", picture: null, icon: null, group: null, data: null, gift: null }, ...more });
  const form = async (what: string, setup: object, lines: object[] = []) => {
    answer = ({ method, url }) => (method === "GET" ? (url.endsWith("/messages") ? { news: lines, gift_rows: { signed_in: 100, everyone: 100 } } : setup) : { id: 7, saved: true });
    const view = show(() => pages[what]());
    await settle();
    const { from, children } = one(view.out, "Loaded").props;
    const made = inside(children(from.data));
    return { get out() { const sheet = one(made.out, "Sheet"); return sheet.type(sheet.props); } };
  };
  const saved = () => sent().filter(({ body }) => body.check !== true).at(-1)!.body;
  const write = async (view: any) => {
    input(view.out, "Title").onChange("Snow");
    input(view.out, "Text").onChange("It snows.");
    await settle();
  };

  it("says nothing of push while it is off", async () => {
    const view = await form("EditNews", OFF);
    expect(all(view.out, ({ props }) => props.label === "Push")).toEqual([]);
    await write(view);
    submit(view.out);
    await settle();
    one(view.out, "Ask").props.onYes();
    await settle();
    expect(saved().news).not.toHaveProperty("push");
  });

  it("rings news by each player's own clock, and only there when somebody wants that", async () => {
    const view = await form("EditNews", SETUP);
    await write(view);
    input(view.out, "Push").onChange("local");
    await settle();
    submit(view.out);
    await settle();
    expect(all(view.out, ({ type }) => type?.name === "Ask")).toEqual([]); // It has no time yet.
    input(view.out, "Day and hour on the player's clock").onChange("2099-01-01T18:00");
    input(view.out, "Also show it in the inbox").onChange(false);
    await settle();
    submit(view.out);
    await settle();
    const ask = one(view.out, "Ask");
    expect(all(ask, ({ type }) => type?.name === "Reach")).toHaveLength(1);
    ask.props.onYes();
    await settle();
    expect(saved().news).toMatchObject({ push: { local: "2099-01-01T18:00" }, shown: false });
  });

  it("lets a member keep news that rings as a draft only", async () => {
    app.may.manage = false;
    const view = await form("EditNews", SETUP);
    await write(view);
    input(view.out, "Push").onChange("start");
    await settle();
    expect(words(view.out)).toContain("can publish news that rings. You can save it as a draft.");
    submit(view.out);
    await settle();
    expect(all(view.out, ({ type }) => type?.name === "Ask")).toEqual([]);
  });

  it("keeps the push of news that is changed, and says what has rung", async () => {
    params = { news: "7" };
    const waits = await form("EditNews", SETUP, [news({ push: { at: soon(1), local: null, next: soon(1) } })]);
    submit(waits.out);
    await settle();
    expect(saved().news).toMatchObject({ push: { at: soon(1) }, shown: true });
    const rang = await form("EditNews", SETUP, [news({ sent: 5, shown: false, push: { at: null, local: null, next: null } })]);
    expect(all(rang.out, ({ props }) => props.label === "Push")).toEqual([]);
    expect(words(rang.out)).toContain("It rang on 5 devices, and news rings only once.");
    submit(rang.out);
    await settle();
    expect(saved().news).toMatchObject({ push: {}, shown: false }); // The server keeps the old one.
  });

  it("says on the line of a news how its push went", () => {
    const html = draw("Messages", { "/api/apps/a1/setup": SETUP, "/api/apps/a1/messages": { news: [news({ sent: 1, failed: 2, opened: 3, push: { at: null, local: null, next: null } }), news({ id: 8, shown: false, push: { at: soon(1), local: null, next: soon(1) } })], gift_rows: { signed_in: 1, everyone: 1 } } });
    expect(html).toContain("Rang on 1 device, opened 3 times, failed on 2.");
    expect(html).toMatch(/Rings at \d{4}-\d\d-\d\d \d\d:\d\d UTC, not in the inbox\./);
  });

  it("gives a text its place and the words for a friend", async () => {
    params = {};
    const view = await form("EditText", SETUP);
    input(view.out, "When it is sent").onChange("friend.asked");
    await settle();
    await write(view);
    input(view.out, "Text").onChange("{friend} asks.");
    input(view.out, "Where it goes").onChange("both");
    await settle();
    expect(input(view.out, "In place of the friend's name").value).toBe("A friend");
    input(view.out, "In place of the friend's name").onChange("");
    await settle();
    submit(view.out);
    await settle();
    expect(sent().filter(({ body }) => body.check === false)).toEqual([]);
    input(view.out, "In place of the friend's name").onChange("Somebody");
    input(view.out, "Hours until the same text can ring again").onChange("48");
    await settle();
    submit(view.out);
    await settle();
    expect(saved().messages.templates[0]).toMatchObject({ on: "friend.asked", to: ["inbox", "push"], friend: "Somebody", every_hours: 48 });
  });

  it("calls a player back by push only, and leaves an old text as it was", async () => {
    const view = await form("EditText", SETUP);
    input(view.out, "When it is sent").onChange("come_back");
    await settle();
    await write(view);
    input(view.out, "Days without playing").onChange("14");
    await settle();
    submit(view.out);
    await settle();
    expect(saved().messages.templates[0]).toMatchObject({ on: "come_back", to: ["push"], after_days: 14 });
    params = { key: "won" };
    const old = { key: "won", on: "goal.done", of: null, title: "Hi", text: "Yes", data: null, picture: null, icon: null, group: null, ends_hours: null, sound: false, off: false, reads: "Sent." };
    const same = await form("EditText", { ...OFF, templates: [old] });
    submit(same.out);
    await settle();
    const text = saved().messages.templates[0];
    expect(text).toMatchObject({ key: "won", sound: false });
    for (const field of ["to", "friend", "every_hours", "after_days"]) expect(text).not.toHaveProperty(field);
  });

  it("rings without a sound when the person says so, and says nothing about it otherwise", async () => {
    const send = async (sound: boolean) => {
      const view = await form("SendMessage", SETUP);
      input(view.out, "Player ids").onChange("u_1");
      await write(view);
      input(view.out, "Ring on their devices too").onChange(true);
      await settle();
      if (!sound) one(view.out, "Sound").props.onChange(false);
      await settle();
      submit(view.out);
      await settle();
      one(view.out, "Ask").props.onYes();
      await settle();
      return sent().at(-1)!.body.send.message;
    };
    expect(await send(true)).not.toHaveProperty("sound");
    expect(await send(false)).toMatchObject({ sound: false });
  });

  it("rings with a message to a few players when it is asked to", async () => {
    const view = await form("SendMessage", SETUP);
    input(view.out, "Player ids").onChange("u_1");
    await write(view);
    input(view.out, "Ring on their devices too").onChange(true);
    await settle();
    submit(view.out);
    await settle();
    one(view.out, "Ask").props.onYes();
    await settle();
    expect(sent().at(-1)!.body.send).toMatchObject({ players: ["u_1"], push: true });
  });
});
