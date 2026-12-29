import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EXAMPLE, MOMENTS, aboutText, byMoment, idsIn, isMoment, lacksText, languagesOf, readsIn, readyFor, stateOf, textsOf, thingsFor, withText, wrongNames, wrongTimes, writtenOf,
} from "../src/message-draft";
import { setup as setupOf } from "../worker/schemas";
import { TRIGGER, fillText, namesInTexts } from "../worker/messages";
import { all, mount, one, settle, viewOf, words } from "./hooks";

/* The pages about messages to players, pressed without a browser (test/hooks.ts), and what their forms make of what somebody types. The server is made up. */

let app: any;
let params: Record<string, string> = {};
const went = vi.fn();
const tell = vi.fn<(text: string, action?: { label: string; run: () => void }) => void>();
vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hooks")).hooks }));
vi.mock("react-router", async (original) => ({
  ...(await original<object>()),
  useParams: () => params,
  useLocation: () => ({ hash: "", key: "one", pathname: "/app/a1", search: "" }),
  useNavigate: () => went,
  useSearchParams: () => [new URLSearchParams(), () => {}],
}));
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }), Words: () => null, SendAction: () => null, Sample: () => null, useFirst: () => ({}), why: () => "" }));
vi.mock("../src/shell", () => ({ useApps: () => ({ data: { apps: [] }, reload: async () => {} }), useStudio: () => ({}), useMe: () => ({}) }));
vi.mock("../src/tell", async (original) => ({ ...(await original<object>()), tell }));
vi.mock("../src/picture", () => ({ redraw: async () => ({ fill: new Blob(["x"]), shape: "wide" }) }));

// By a glob, as in test/kit.test.ts: the types of a browser are not here.
const PAGES = import.meta.glob<Record<string, any>>("../src/{feedback,gift-picker,message-forms,messages}.tsx");
const page = (name: string) => PAGES[`../src/${name}.tsx`]!();

type Call = { url: string; method: string; body: any };
let calls: Call[];
let answer: (call: Call) => unknown;
const views: { end: () => void }[] = [];
const show = <T,>(run: () => T) => {
  const view = mount(run);
  views.push(view);
  return view;
};
/** The component of an element that a page drew, shown by itself. */
const inside = (element: any) => show<any>(() => element.type(element.props));
/** What a `Loaded` shows once its answer is there. */
const loaded = (tree: unknown) => {
  const { from, children } = one(tree, "Loaded").props;
  return children(from.data);
};
const button = (tree: unknown, label: string) => one(tree, "Button", (props) => words(props.children).startsWith(label)).props;
const press = (tree: unknown, label: string) => button(tree, label).onClick({ currentTarget: null });
const field = (tree: unknown, label: string) => all(tree, ({ props }) => props.label === label)[0]!.props;
const submit = (tree: unknown) => one(tree, "form").props.onSubmit({ preventDefault: () => {} });
/** A question inside the form of the page would send that form too: the browser loads the page again, and nothing is sent to us. */
const askedOutside = (tree: unknown) => all(one(tree, "form"), ({ type }) => type?.name === "Ask").length === 0;
const posts = () => calls.filter(({ method }) => method === "POST");

const text = (more: object = {}) => ({ key: "soon", on: "streak.ends", of: null, title: "Hurry", text: "Play now.", data: null, picture: null, icon: null, group: null, ends_hours: null, off: false, reads: "Sent.", ...more }) as any;
const line = (more: object = {}) =>
  ({ id: 7, state: "live", template: null, segment: null, from: "signed_in", shown: true, sent: 0, failed: 0, opened: 0, taken: 3, starts: "2020-01-01T00:00:00.000Z", ends: "2099-01-01T00:00:00.000Z", created: "2020-01-01T00:00:00.000Z", message: { title: "Snow", text: "Two weeks.", data: null, picture: null, icon: null, group: null, gift: [{ currency: "coins", amount: 25 }] }, ...more }) as any;
const HAT = { key: "hat", title: "Red hat", off: false, icon: "https://a.example/icons/crown.svg", ends: null } as any;
const gift_rows = { signed_in: 14_000, everyone: 7_000 };
const setup = (more: object = {}) => ({ messages: { inbox_days: 12 }, templates: [], languages: ["en"], streaks: [], goals: [], counters: [], segments: [], rules: [], leagues: [], checks: {}, feedback: true, items: [HAT], currencies: [{ key: "coins", title: "Coins", off: false, levels: null, icon: null }], ...more });

beforeEach(() => {
  const nothing = { focus: () => {} };
  vi.stubGlobal("document", { body: nothing, activeElement: nothing, visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {}, getElementById: () => null });
  app = { id: "a1", name: "Nest", status: "live", ahead: 0, workspace: { id: "w", name: "Night Owl" }, may: { boards: true, manage: true, clear: true, messages: true }, boards: [] };
  params = {};
  calls = [];
  tell.mockClear();
  went.mockClear();
  vi.stubGlobal("fetch", async (url: string, init: { method: string; body?: unknown }) => {
    const call = { url, method: init.method, body: typeof init.body === "string" ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const said = await answer(call);
    return said instanceof Response ? said : Response.json(said);
  });
});
afterEach(() => {
  for (const view of views.splice(0)) view.end();
  vi.unstubAllGlobals();
});

describe("what the forms make of what somebody types", () => {
  it("sends one text without a language, and several by their language", () => {
    const written = writtenOf(["en", "de"], undefined);
    written.en = { title: " Hi ", text: "There" };
    expect(textsOf(written)).toEqual({ title: "Hi", text: "There" });
    written.de = { title: "Hallo", text: "Da" };
    expect(textsOf(written)).toEqual({ title: { en: "Hi", de: "Hallo" }, text: { en: "There", de: "Da" } });
    expect(writtenOf(["en", "de"], textsOf(written))).toEqual({ en: { title: "Hi", text: "There" }, de: { title: "Hallo", text: "Da" } });
    expect(languagesOf(["en"], { title: { en: "a", fr: "b" }, text: "c" })).toEqual(["en", "fr"]); // One that came over the API is not lost.
  });

  it("says what is missing, and which language a player reads instead", () => {
    expect(lacksText({ en: { title: "", text: "" } })).toBe("Write a title.");
    expect(lacksText({ en: { title: "a", text: "b" }, de: { title: "a", text: "" } })).toBe("Write a text in German.");
    expect(lacksText({ en: { title: "a", text: "b" }, de: { title: "", text: "" } })).toBeUndefined();
    expect(lacksText({ en: { title: "a".repeat(81), text: "b" } })).toContain("too long");
    const written = { en: { title: "a", text: "b" }, pt: { title: "c", text: "d" }, "pt-br": { title: "", text: "" } };
    expect([readsIn(written, "pt-br"), readsIn(written, "de"), readsIn({ en: { title: "", text: "" } }, "en")]).toEqual(["pt", "en", null]);
  });

  it("knows each name that a text may use, and has ready words that the server takes", () => {
    for (const [on, { title, text }] of Object.entries(MOMENTS)) {
      if (!isMoment(on)) throw new Error(on);
      expect(wrongNames(on, { en: { title, text } }), on).toBeUndefined();
      expect(setupOf.safeParse({ messages: { templates: [{ key: "one", on, title, text, ...(on === "come_back" && { to: ["push"] }) }] } }).success, on).toBe(true);
      const { names } = TRIGGER[on];
      for (const name of names ?? []) expect(Object.keys(EXAMPLE), name).toContain(name); // The preview fills it in.
      if (names) expect(namesInTexts(title, text).every((name) => names.includes(name)), on).toBe(true);
    }
    expect(wrongNames("streak.ends", { en: { title: "{city}", text: "" } })).toContain("{city}");
    expect(isMoment("toString")).toBe(false);
  });

  it("knows every trigger that the server takes in a template, and every word of its `of`", () => {
    const { shape } = setupOf.shape.messages.unwrap().unwrap().shape.templates.unwrap().element;
    expect(Object.keys(MOMENTS).sort()).toEqual([...shape.on.options].sort());
    const data = { streaks: [], goals: [], currencies: [], counters: [], items: [HAT, { ...HAT, key: "sale", ends: "2027-01-01T00:00:00Z" }], boards: [] } as any;
    for (const on of shape.on.options) {
      const { label, about, title, text } = MOMENTS[on];
      for (const words of [label, about, title, text]) expect(words, on).toBeTruthy();
      const { of } = TRIGGER[on];
      expect(MOMENTS[on].thing === null, on).toBe(of === null);
      if (of instanceof Array) expect(thingsFor(on, data).map(({ key }) => key).sort(), on).toEqual([...of].sort());
    }
    expect(thingsFor("sale.ends", data).map(({ key }) => key)).toEqual(["sale"]);
  });

  it("has words of its own for a reminder, and names the moment in the list", () => {
    for (const of of ["ready", "your_turn", "turn_ends", "result", "stand_in"]) {
      const ready = readyFor("room", of);
      expect(ready).not.toBe(MOMENTS.room);
      expect(namesInTexts(ready.title, ready.text)).toEqual(["title"]);
    }
    expect(readyFor("room", "")).toBe(MOMENTS.room);
    expect([aboutText({ on: "room", of: "turn_ends" }), aboutText({ on: "room", of: null }), aboutText({ on: "goal.done", of: "first" })]).toEqual(["News about a match: their turn ends soon", "News about a match", "An achievement is done"]);
  });

  it("says whose place it is when a friend passed them", () => {
    expect(fillText(MOMENTS["friend.passed"].text, { friend: "Bob", place: 1, title: "Sprint" })).toBe("Bob is now number 1 in Sprint.");
  });

  it("offers only the things that a text can be about", () => {
    const data = { streaks: [{ key: "a", title: "A", warn_before: 0 }, { key: "b", title: "B", warn_before: 60 }], goals: [], currencies: [], counters: [{ key: "c", title: "C", refill: null, for: "player" }], items: [] } as any;
    const boards = [{ key: "all", title: "All", period: "all" }, { key: "week", title: "Week", period: "week", unchecked: true }, { key: "cup", title: "Cup", period: "once" }];
    const keys = (on: any) => thingsFor(on, { ...data, boards }).map(({ key }) => key);
    expect([keys("streak.ends"), keys("counter.full"), keys("period.closed"), keys("friend.passed"), keys("board.ends"), keys("rule")]).toEqual([["b"], [], ["week"], ["all", "cup"], ["cup"], []]);
  });

  it("keeps the text for one thing before the one for all, and leaves other kinds out", () => {
    const [all_, first, other] = [text({ key: "all" }), text({ key: "first", of: "a" }), text({ key: "won", on: "goal.done" })];
    const { reads: _, ...fresh } = text({ key: "new", of: "b" });
    // Which text a player gets after the save: what was sent comes first, then the rest as it was.
    const sentFor = (old: any[], one: any, of: string) => {
      const sent = withText(old, one);
      return [...sent, ...old.filter(({ key }) => !sent.some((each) => each.key === key))].find((each) => each.on === "streak.ends" && (each.of === null || each.of === of))?.key;
    };
    expect(["a", "b", "c"].map((of) => sentFor([first, other, all_], fresh, of))).toEqual(["first", "new", "all"]);
    expect(withText([first, other, all_], fresh).map(({ key }) => key)).toEqual(["new"]);
    const { reads: ___1, ...general } = text({ key: "all", title: "Hurry" });
    expect(["a", "b", "c"].map((of) => sentFor([first, all_], general, of))).toEqual(["first", "all", "all"]);
    expect(withText([first, text({ key: "again", of: "a" }), all_], { ...fresh, key: "more", of: "a" }).map(({ key }) => key)).toEqual(["first", "again", "more"]);
    const { reads: ___, ...rule } = text({ key: "two", on: "rule" });
    expect(withText([text({ key: "one", on: "rule" }), text({ key: "two", on: "rule" })], rule).map(({ key }) => key)).toEqual(["two"]);
    const { reads: ____, ...every } = text({ key: "every" });
    expect(withText([all_, first], every).map(({ key }) => key)).toEqual(["first", "all", "every"]);
    const { reads: __, ...off } = { ...first, off: true };
    expect(withText([first, other, all_], off).map(({ key, off }) => [key, off])).toEqual([["first", true]]);
    expect(withText([first], fresh)[0]).not.toHaveProperty("reads");
    expect(byMoment([text({ on: "room.asked", key: "x" }), text(), other]).map(({ key }) => key)).toEqual(["won", "soon", "x"]);
  });

  it("checks times, gifts and pasted ids", async () => {
    const { draftsOf, giftWords, readGifts } = await page("gift-picker");
    const now = Date.parse("2026-12-22T12:00:00Z");
    const at = (days: number) => new Date(now + days * 86_400_000).toISOString();
    expect(wrongTimes({ starts: null, ends: at(7) }, now, 90)).toEqual({ starts: undefined, ends: undefined });
    expect(wrongTimes({ starts: at(-1), ends: at(7) }, now, 90).starts).toContain("over");
    expect(wrongTimes({ starts: at(3), ends: at(2) }, now, 90).ends).toContain("after the start");
    expect(wrongTimes({ starts: null, ends: at(91) }, now, 90).ends).toContain("90 days");
    expect(wrongTimes({ starts: null, ends: at(1) }, now, 90, now - 95 * 86_400_000).ends).toContain("90 days"); // Counted from its real start.
    expect([stateOf({ state: "live", starts: at(1) }, now), stateOf({ state: "live", starts: at(-1) }, now), stateOf({ state: "draft", starts: at(1) }, now)]).toEqual(["waits", "live", "draft"]);
    const old = [{ currency: "coins", amount: 5 }, { item: "hat", amount: 1 }];
    const [goods, [coins, hat]] = [setup() as any, draftsOf(old)];
    expect(readGifts(goods, [{ ...coins!, amount: "9" }, hat!])).toEqual([{ currency: "coins", amount: 9 }, { item: "hat", amount: 1 }]);
    for (const wrong of [[], [{ ...coins!, amount: "" }], [{ ...coins!, amount: "0" }], [{ ...coins!, key: "gems" }], [coins!, coins!]]) expect(readGifts(goods, wrong)).toBeNull();
    expect(giftWords(goods, old)).toBe("5 Coins, 1 Red hat");
    expect(giftWords({ ...goods, items: [], currencies: [] }, old)).toBe("5 coins, 1 hat"); // By their keys, as long as nobody knows the titles.
    expect(idsIn(" u_1\nu_2, u_1;u_3 ")).toEqual(["u_1", "u_2", "u_3"]);
  });
});

describe("the page Messages", () => {
  const open = async (data: object, news: object[] = []) => {
    answer = ({ url, method }) => (method === "POST" ? { saved: true, removed: true } : url.endsWith("/messages") ? { news, gift_rows } : data);
    const { Messages } = await page("messages");
    const view = show(() => Messages());
    await settle();
    return view;
  };

  it("begins with one switch, and says what is in the way for somebody else", async () => {
    const view = await open(setup({ messages: null }));
    const off = inside(one(loaded(view.out), "Off"));
    press(off.out, "Turn on messages");
    await settle();
    expect(posts().map(({ url, body }) => [url, body])).toEqual([["/api/apps/a1/setup", { messages: { inbox_days: 30 }, check: false }]]);
    app.may.manage = false;
    off.draw();
    expect(all(off.out, ({ type }) => type?.name === "Button")).toEqual([]);
    expect(words(off.out)).toContain("An owner or an admin of Night Owl can turn them on.");
  });

  it("says where a message rings, and nothing of push to an app for children", async () => {
    const said = async (push: object | null) => words(loaded((await open(setup({ messages: { inbox_days: 12, push } }))).out));
    expect(await said(null)).toContain("turn on push");
    expect(await said({})).toContain("See what rang");
    app.for_children = true;
    expect(await said(null)).not.toContain("push");
  });

  it("names the news that comes back when messages are off, and lets a person end it there", async () => {
    const view = await open(setup({ messages: null }), [line(), line({ id: 8, state: "draft", ends: "2020-01-02T00:00:00.000Z" }), line({ id: 9, state: "ended" })]);
    expect(words(inside(one(loaded(view.out), "Off")).out)).toContain("Players will also see your news again");
    const part = inside(one(loaded(view.out), "NewsPart"));
    const [row, ...more] = all(part.out, ({ type }) => type?.name === "News").map(inside);
    expect(more).toEqual([]);
    expect(words(row!.out)).toContain("hidden while messages are off");
    expect(all(row!.out, ({ type }) => type?.name === "Go")).toEqual([]);
    press(row!.out, "End");
    await settle();
    one(part.out, "Ask").props.onYes();
    await settle();
    expect(posts().map(({ body }) => body)).toEqual([{ id: 7 }]);
  });

  it("says that the end of a draft is over", async () => {
    const view = await open(setup(), [line({ state: "draft", ends: "2020-01-02T00:00:00.000Z" })]);
    const row = inside(one(inside(viewOf(loaded(view.out), "")).out, "News"));
    expect(words(row.out)).toContain("Its end is over.");
    expect(words(row.out)).toContain("Continue");
  });

  it("shows counts of gifts, and asks before it ends news", async () => {
    const view = await open(setup(), [line(), line({ id: 8, state: "ended" })]);
    const part = inside(viewOf(loaded(view.out), ""));
    const [live, ended] = all(part.out, ({ type }) => type?.name === "News").map(inside);
    expect(words(live!.out)).toContain("25 Coins, taken by 3 players");
    expect(all(ended!.out, ({ type }) => type?.name === "Button")).toEqual([]);
    press(live!.out, "End");
    await settle();
    expect(posts()).toEqual([]);
    const ask = one(part.out, "Ask");
    expect(words(ask.props.children)).toContain("nobody can take its gift any more");
    ask.props.onYes();
    await settle();
    expect(posts().map(({ url, body }) => [url, body])).toEqual([["/api/apps/a1/news/delete", { id: 7 }]]);
  });

  it("lets a viewer read and change nothing", async () => {
    app.may = { boards: false, manage: false, clear: false, messages: false };
    const view = await open(setup({ templates: [text()] }), [line()]);
    const tree = loaded(view.out);
    const parts = ["", "+texts", "+settings"].map((at) => inside(viewOf(tree, at)).out);
    const rows = [...all(parts, ({ type }) => ["News", "Text"].includes(type?.name))].map((row) => inside(row).out);
    expect(rows.length).toBe(2);
    expect(all([view.out, ...parts, ...rows], ({ type }) => ["Button", "Go", "Switch", "Field", "Num"].includes(type?.name))).toEqual([]);
  });

  it("reads the settings by no clock, and saves the days as somebody else set them", async () => {
    vi.useFakeTimers();
    try {
      let days = 12;
      answer = ({ url, method }) => (method === "POST" ? { saved: true } : url.endsWith("/messages") ? { news: [], gift_rows } : setup({ messages: { inbox_days: days } }));
      const { Messages } = await page("messages");
      const view = show(() => Messages());
      await vi.advanceTimersByTimeAsync(10);
      const part = inside(viewOf(loaded(view.out), "+settings"));
      field(part.out, "Languages you write in").onChange("en, de");
      days = 20; // A teammate, meanwhile.
      await vi.advanceTimersByTimeAsync(120_000);
      expect(calls.filter(({ url }) => url.endsWith("/setup"))).toHaveLength(1);
      expect(field(part.out, "Languages you write in").value).toBe("en, de");
      expect(one(part.out, "SaveRow").props.dirty).toBe(true);
      submit(part.out);
      await vi.advanceTimersByTimeAsync(10);
      expect(posts().map(({ body }) => body)).toEqual([{ messages: { inbox_days: 20 }, languages: ["en", "de"], check: false }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("turns a text off as it is now, and keeps the days", async () => {
    let title = "Hurry";
    const [first, rest] = [() => text({ key: "one", of: "daily", title }), text({ key: "all" })];
    answer = ({ url, method }) => (method === "POST" ? { saved: true } : url.endsWith("/messages") ? { news: [], gift_rows } : setup({ templates: [first(), rest] }));
    const { Messages } = await page("messages");
    const view = show(() => Messages());
    await settle();
    const list = inside(viewOf(loaded(view.out), "+texts"));
    const row = inside(all(list.out, ({ type, props }) => type?.name === "Text" && props.one.key === "one")[0]);
    title = "Hurry up"; // A teammate, meanwhile.
    one(row.out, "Switch").props.onChange(false);
    await settle();
    expect(posts()[0]!.body.messages).toMatchObject({ inbox_days: 12, templates: [{ key: "one", title: "Hurry up", off: true }] });
  });
});

describe("the forms", () => {
  const form = async (name: "EditNews" | "EditText" | "SendMessage", data: object, inner: string, news: object[] = [], post: unknown = { id: 9 }) => {
    answer = ({ url, method }) => (method === "POST" ? post : url.endsWith("/messages") ? { news, gift_rows } : data);
    const Page_ = (await page("message-forms"))[name];
    const outer = show(() => Page_());
    await settle();
    const drawn = loaded(outer.out);
    if (drawn.type.name !== inner) return { out: inside(drawn).out, draw: () => {} };
    const made = inside(drawn);
    return { get out() { const sheet = one(made.out, "Sheet"); return sheet.type(sheet.props); }, draw: made.draw };
  };
  const gives = async (view: { out: unknown }, drafts: object[]) => (one(view.out, "Gifts").props.onChange(drafts), await settle());
  const type = async (view: { out: unknown }, label: string, value: unknown) => (field(view.out, label).onChange(value), await settle());

  it("asks for hours only in the reminder before a turn ends", async () => {
    params = { key: "one" };
    const hours = async (of: string) => {
      const view = await form("EditText", setup({ templates: [{ ...text({ key: "one" }), on: "room", of, hours_before: of === "turn_ends" ? 6 : null }] }), "TextForm");
      return all(view.out, ({ props }) => props.label === "Hours before").map(({ props }) => props.hint);
    };
    expect(await hours("turn_ends")).toEqual([expect.stringContaining("before the time for the turn is over")]);
    expect(await hours("stand_in")).toEqual([]);
  });

  it("turns a text off when its tick On goes", async () => {
    params = { key: "one" };
    const view = await form("EditText", setup({ templates: [text({ key: "one" })] }), "TextForm", [], { saved: true, templates: [] });
    expect(field(view.out, "On").checked).toBe(true);
    await type(view, "On", false);
    expect(field(view.out, "On").checked).toBe(false);
    submit(view.out);
    await settle();
    expect(posts()[0]!.body.messages.templates).toMatchObject([{ key: "one", off: true }]);
  });

  it("asks before it publishes news, and saves a draft at once", async () => {
    const view = await form("EditNews", setup(), "NewsForm");
    expect(button(view.out, "Publish").disabled).toBe(true);
    await type(view, "Title", "Snow");
    await type(view, "Text", "Two weeks.");
    await gives(view, [{ kind: "currency", key: "coins", amount: "" }]);
    expect(button(view.out, "Publish").disabled).toBe(true);
    await gives(view, [{ kind: "currency", key: "coins", amount: "25" }]);
    expect(words(view.out)).toContain("25 Coins");
    submit(view.out);
    await settle();
    expect(posts()).toEqual([]);
    expect(words(one(view.out, "Ask").props.children)).toContain("can take 25 Coins once");
    expect(askedOutside(view.out)).toBe(true);
    expect(words(one(view.out, "Ask").props.children)).toContain("About 2,333 players can take it");
    one(view.out, "Ask").props.onYes();
    await settle();
    const { url, body } = posts()[0]!;
    expect([url, body.id, body.news]).toEqual(["/api/apps/a1/news", undefined, { message: { title: "Snow", text: "Two weeks.", data: null, group: null, icon: null, picture: null, gift: [{ currency: "coins", amount: 25 }] }, segment: null, from: "signed_in", ends: expect.stringMatching(/Z$/) }]);
    expect(went).toHaveBeenCalledWith("/app/a1/messages#news-9");
    await button(view.out, "Save as a draft").onClick();
    await settle();
    expect(posts()[1]!.url).toBe("/api/apps/a1/news/save");
  });

  it("lets a member write a gift in a draft only", async () => {
    app.may.manage = false;
    const view = await form("EditNews", setup(), "NewsForm");
    await type(view, "Title", "Snow");
    await type(view, "Text", "Two weeks.");
    expect(button(view.out, "Publish").disabled).toBe(false);
    await gives(view, [{ kind: "item", key: "hat", amount: "1" }]);
    expect([button(view.out, "Publish").disabled, button(view.out, "Save as a draft").disabled]).toEqual([true, false]);
    expect(words(view.out)).toContain("Only an owner or an admin of Night Owl can publish news with a gift.");
    submit(view.out);
    await settle();
    expect(all(view.out, ({ type }) => type?.name === "Ask")).toEqual([]);
  });

  it("changes live news without a draft, and keeps what only the API can set", async () => {
    params = { news: "7" };
    const old = line();
    old.message.data = { level: 3 };
    old.message.gift = [{ item: "hat", amount: 1 }];
    old.ends = new Date(Date.now() + 86_400_000).toISOString();
    old.starts = new Date(Date.now() - 86_400_000).toISOString();
    const view = await form("EditNews", setup(), "NewsForm", [old]);
    expect(all(view.out, ({ type, props }) => type?.name === "Button" && words(props.children) === "Save as a draft")).toEqual([]);
    expect(all(view.out, ({ props }) => props.label === "When it starts")).toEqual([]);
    submit(view.out);
    await settle();
    expect(posts()[0]!.body).toMatchObject({ id: 7, news: { message: { data: { level: 3 }, gift: [{ item: "hat", amount: 1 }] } } });
    expect(posts()[0]!.body.news).not.toHaveProperty("starts");
  });

  it("shows no form for news that ended, while messages are off, or to somebody who may not", async () => {
    params = { news: "7" };
    expect(words(one((await form("EditNews", setup(), "NewsForm", [line({ state: "ended" })])).out, "Gone").props.text)).toContain("has ended");
    params = {};
    expect(one((await form("EditText", setup({ messages: null }), "TextForm")).out, "Gone").props.text).toContain("off");
    app.may.manage = false;
    const { SendMessage } = await page("message-forms");
    const closed = show<any>(() => SendMessage());
    expect(closed.out.props.text).toContain("does not allow");
  });

  it("makes a text from ours, and saves it before the one for all", async () => {
    const data = setup({ templates: [text({ key: "goal-done", on: "goal.done" })], goals: [{ key: "first", title: "First win" }] });
    const view = await form("EditText", data, "TextForm", [], { saved: true, templates: [] });
    press(view.out, "Start from our text");
    await settle();
    expect(words(view.out)).toContain("You completed First win."); // The preview has the name filled in.
    await type(view, "For which achievement or quest", "first");
    expect(field(view.out, "Key").value).toBe("goal-done-2");
    submit(view.out);
    await settle();
    const saved = posts().filter(({ body }) => body.check === false)[0]!.body;
    expect(saved.messages).toMatchObject({ inbox_days: 12, templates: [{ key: "goal-done-2", on: "goal.done", of: "first", title: "You did it", off: false }] });
    await type(view, "Text", "Hi {city}");
    expect(field(view.out, "Text").wrong).toContain("{city}");
  });

  it("sends to a few players once, however often it is tried, and names who did not get it", async () => {
    let fail = true;
    const view = await form("SendMessage", setup(), "SendForm");
    answer = () => (fail ? Response.json({ error: "over_budget", message: "" }, { status: 429 }) : { sent: 1, ringing: 0, unknown: ["u_2"], full: [], restricted: [], off: [], duplicate: false });
    await type(view, "Player ids", "u_1\nu_2");
    await type(view, "Title", "Hi");
    await type(view, "Text", "There");
    submit(view.out);
    await settle();
    expect(one(view.out, "Ask").props.title).toBe("Send this to 2 players?");
    expect(askedOutside(view.out)).toBe(true);
    one(view.out, "Ask").props.onYes();
    await settle();
    fail = false;
    one(view.out, "Ask").props.onYes();
    await settle();
    const [first, second] = posts();
    expect(first!.body.key).toMatch(/^[\w-]{36}$/);
    expect(second!.body).toEqual(first!.body);
    expect(first!.body.send).toMatchObject({ players: ["u_1", "u_2"], message: { title: "Hi", text: "There", gift: null } });
  });

  it("gives a message that was changed after a failed try a key of its own", async () => {
    let fail = true;
    const view = await form("SendMessage", setup(), "SendForm");
    answer = () => (fail ? Response.json({ error: "over_budget", message: "" }, { status: 429 }) : { sent: 2, ringing: 0, unknown: [], full: [], restricted: [], off: [], duplicate: false });
    await type(view, "Player ids", "u_1");
    await type(view, "Title", "Hi");
    await type(view, "Text", "There");
    submit(view.out);
    await settle();
    one(view.out, "Ask").props.onYes();
    await settle();
    one(view.out, "Ask").props.onNo();
    await settle();
    fail = false;
    await type(view, "Player ids", "u_1\nu_2");
    submit(view.out);
    await settle();
    one(view.out, "Ask").props.onYes();
    await settle();
    const [first, second] = posts();
    expect(second!.body.send.players).toEqual(["u_1", "u_2"]);
    expect(second!.body.key).not.toBe(first!.body.key);
  });
});

describe("the answer to a message of a player", () => {
  const written = { id: "m1", player: "u_1", kind: "bug", text: "The door", version: null, sent_at: "2026-12-22T00:00:00Z", ends_at: "2027-01-22T00:00:00Z", done_at: null, marked: false };
  it("is there once, only with messages on, and is sent from the question", async () => {
    answer = () => ({ answered: "2026-12-22T00:00:00Z" });
    const { useMessages } = await page("feedback");
    let on = false;
    const view = show<any>(() => useMessages(async () => {}, on));
    const has = (one_: object) => all(view.out.acts(one_), ({ props }) => props.children === "Answer").length;
    expect(has(written)).toBe(0);
    on = true;
    view.draw();
    expect([has(written), has({ ...written, answered_at: "2026-12-22T00:00:00Z" })]).toEqual([1, 0]);
    press(view.out.acts(written), "Answer");
    await settle();
    expect(view.out.question.props.disabled).toBe(true);
    field(view.out.question, "Your answer").onChange(" It opens now. ");
    await settle();
    // Closed and opened again, what was typed is still there. For another message it begins empty.
    const typed = async (of: object) => {
      view.out.question.props.onNo();
      await settle();
      press(view.out.acts(of), "Answer");
      await settle();
      return field(view.out.question, "Your answer").value;
    };
    expect(await typed(written)).toBe(" It opens now. ");
    expect(await typed({ ...written, id: "m2" })).toBe("");
    expect(await typed(written)).toBe("");
    field(view.out.question, "Your answer").onChange(" It opens now. ");
    await settle();
    view.out.question.props.onYes();
    await settle();
    expect(posts().map(({ url, body }) => [url, body])).toEqual([["/api/apps/a1/feedback/answer", { id: "m1", text: "It opens now." }]]);
    expect(view.out.question).toBeUndefined();
  });
});
