import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Element, all, mount, one, settle, viewOf, words } from "./hooks";

/* What the pages share, pressed without a browser (test/hooks.ts): the way to a part, an ended sign-in, and the presses that are easy to lose something with. */

let app: any;
let hash = "";
let key = "one";
const tell = vi.fn<(text: string, action?: { label: string; run: () => void }) => void>();
vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hooks")).hooks }));
vi.mock("react-router", async (original) => ({ ...(await original<object>()), useLocation: () => ({ hash, key, pathname: "/app/a1", search: "" }), useNavigate: () => () => {} }));
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }), Words: () => null }));
vi.mock("../src/shell", () => ({ useApps: () => ({ reload: async () => {} }), useStudio: () => ({}), useMe: () => ({}) }));
vi.mock("../src/tell", async (original) => ({ ...(await original<object>()), tell }));

// By a glob, as in test/kit.test.ts: the types of a browser are not here.
const FILES = import.meta.glob<Record<string, any>>("../src/{api.ts,ui.tsx,settings.tsx,player-settings.tsx,privacy.tsx,sign-in-with.tsx,changes.tsx,copies.tsx,people.tsx}");
const file = (name: string) => FILES[`../src/${name}`]!();

type Call = { url: string; method: string; body: any };
let calls: Call[];
let answer: (call: Call) => unknown;
const views: { end: () => void }[] = [];
const show = <T>(run: () => T) => {
  const view = mount(run);
  views.push(view);
  return view;
};
/** The component of an element that a page drew, shown by itself. */
const inside = (element: Element, more: () => object = () => ({})) => show<any>(() => element.type({ ...element.props, ...more() }));
const links = (tree: unknown) => all(tree, ({ type }) => type === "a").map(({ props }) => [props.href, props.target]);

beforeEach(() => {
  app = { id: "a1", name: "Nest", logo: null, banner: null, status: "live", test_of: null, for_children: false, workspace: { id: "w", name: "Night Owl" }, may: { boards: true, manage: true, clear: true, messages: true, own: true }, boards: [] };
  [hash, key, calls] = ["", "one", []];
  tell.mockClear();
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

it("goes to a part that arrives after the data, and only once for each link", async () => {
  const { useWayTo } = await file("ui.tsx");
  let there = false;
  const heading = { tabIndex: 0, focus: vi.fn() };
  const part = { querySelector: () => heading, scrollIntoView: vi.fn() };
  vi.stubGlobal("document", { getElementById: () => (there ? part : null) });
  hash = "#budget";
  const view = show(() => useWayTo("budget"));
  expect(part.scrollIntoView).not.toHaveBeenCalled();
  there = true;
  view.draw(); // The data arrived, and the page draws again.
  view.draw(); // The read of a minute later.
  expect([part.scrollIntoView.mock.calls.length, heading.focus.mock.calls.length, heading.tabIndex]).toEqual([1, 1, -1]);
  key = "two"; // The link is pressed again.
  view.draw();
  expect(part.scrollIntoView).toHaveBeenCalledTimes(2);
});

it("stays at a part while what is above it still loads, until the person does something", async () => {
  const { keepAtTop } = await file("ui.tsx");
  let grew = () => {};
  const ended = vi.fn();
  vi.stubGlobal("document", {});
  vi.stubGlobal("ResizeObserver", class { constructor(run: () => void) { grew = run; } observe() {} disconnect = ended; });
  const part = { scrollIntoView: vi.fn() };
  keepAtTop(part);
  grew();
  expect([part.scrollIntoView.mock.calls.length, ended.mock.calls.length]).toEqual([2, 0]);
  dispatchEvent(new Event("wheel") as never);
  expect(ended).toHaveBeenCalledOnce();
});

describe("a sign-in that ended", () => {
  const signedOut = () => Response.json({ error: "signed_out", message: "Sign in first." }, { status: 401 });
  const page = (pathname: string) => {
    const assign = vi.fn();
    vi.stubGlobal("location", { pathname, search: "?x=1", hash: "#u_1002", assign });
    return assign;
  };

  it("leaves a page that holds something where it is, and says what to do", async () => {
    const assign = page("/app/a1");
    const { api, useData, useAct, SIGNED_OUT } = await file("api.ts");
    let out = false;
    answer = () => (out ? signedOut() : { name: "Nest" });
    const read = show<any>(() => useData("/api/apps/a1"));
    await settle();
    out = true;
    await read.out.reload(); // A read in the background, while somebody types.
    await settle();
    const save = show<any>(() => useAct(() => api("/api/apps/a1", { method: "PATCH", body: {} })));
    await save.out.act();
    await settle();
    expect(assign).not.toHaveBeenCalled();
    expect(read.out.data).toEqual({ name: "Nest" });
    for (const problem of [read.out.problem, save.out.problem]) expect(problem).toMatchObject({ code: "signed_out", message: SIGNED_OUT });
    expect(SIGNED_OUT).toBe("Your sign-in ended. Sign in in another tab, then press again.");
  });

  it("sends a page with nothing on it to sign in at once, without what stands behind the #", async () => {
    const assign = page("/app/a1/players");
    const { useData } = await file("api.ts");
    answer = signedOut;
    show(() => useData("/api/apps/a1"));
    await settle();
    expect(assign.mock.calls).toEqual([["/signin?next=%2Fapp%2Fa1%2Fplayers%3Fx%3D1"]]);
  });

  it("leaves the page of an agent's question to its own way", async () => {
    const assign = page("/connect");
    const { useData } = await file("api.ts");
    answer = signedOut;
    show(() => useData("/api/agents/c1"));
    await settle();
    expect(assign).not.toHaveBeenCalled();
  });

  it("gives a way to sign in that opens a new tab, wherever the words show", async () => {
    const { SIGNED_OUT } = await file("api.ts");
    const { Wrong, Trouble, Field } = await file("ui.tsx");
    const way = [["/signin", "_blank"]];
    expect(links(Wrong({ children: SIGNED_OUT }))).toEqual(way);
    expect(links(Trouble({ problem: { code: "signed_out", message: SIGNED_OUT } }))).toEqual(way);
    expect(links(show(() => Field({ label: "Name", value: "Nest", onChange: () => {}, wrong: SIGNED_OUT })).out)).toEqual(way);
    expect(links(Wrong({ children: "Another thing." }))).toEqual([]);
  });

  it("keeps the message with that way on screen, with no clock to take it", async () => {
    const { SIGNED_OUT } = await file("api.ts");
    const { Teller } = await file("ui.tsx");
    const teller = show<any>(() => Teller({ children: null }));
    (await vi.importActual<{ tell: (text: string) => void }>("../src/tell")).tell(SIGNED_OUT);
    await settle();
    const message = inside(all(teller.out, ({ type }) => type?.name === "Message")[0]!);
    expect(links(message.out)).toEqual([["/signin", "_blank"]]);
    expect(all(message.out, ({ type }) => type === "i")).toEqual([]); // The line is the clock.
  });
});

it("says a program's refusal in words for a person, and keeps words that were written for one", async () => {
  const { api } = await file("api.ts");
  const { REASONS } = await import("../worker/reasons");
  const said = async (error: string, message: string) => {
    answer = () => Response.json({ error, message }, { status: 500 });
    return api("/api/apps/a1", { method: "POST", body: {} }).then(() => "", (problem: { message: string }) => problem.message);
  };
  expect(await said("internal", REASONS.internal)).toBe("Something broke on our side. Try again in a moment.");
  expect(await said("closed_for_now", REASONS.closed_for_now)).toBe("This app is being restored. Try again in a few minutes.");
  // The desk says which app a restore left half done.
  expect(await said("closed_for_now", "A restore of this app stopped half way.")).toBe("A restore of this app stopped half way.");
});

it("takes the refusal of a name away once somebody types again", async () => {
  const { Settings } = await file("settings.tsx");
  answer = () => Response.json({ error: "invalid", message: "This name is taken." }, { status: 400 });
  const form = inside(viewOf(show<any>(() => Settings()).out).props.children[0]);
  const name = () => one(form.out, "Field").props;
  name().onChange("Nest 2");
  await settle();
  one(form.out, "form").props.onSubmit({ preventDefault() {} });
  await settle();
  expect(name().wrong).toBeTruthy();
  name().onChange("Nest 3");
  await settle();
  expect(name().wrong).toBeUndefined();
});

it("offers an Undo after the banner is taken away, which puts the same picture back", async () => {
  const { Settings } = await file("settings.tsx");
  app.banner = "/picture/b1";
  answer = () => ({});
  const view = show<any>(() => Settings());
  const banner = inside(one(inside(viewOf(view.out).props.children[0]).out, "AppBanner"));
  one(banner.out, "BannerField").props.onChange();
  await settle();
  expect(calls).toEqual([{ url: "/api/apps/a1/banner", method: "DELETE" }]);
  const [says, action] = tell.mock.lastCall!;
  expect([says, action?.label]).toEqual(["The banner is taken away.", "Undo"]);
  action!.run();
  await settle();
  expect(calls.at(-1)).toEqual({ url: "/api/apps/a1/banner", method: "PUT", body: { banner: "picture:b1" } });
  expect(tell).toHaveBeenLastCalledWith("The banner is as it was.");
});

it("turns teams on again with the size that they had", async () => {
  const { PlayerSettings } = await file("player-settings.tsx");
  let size: number | undefined = 100;
  answer = () => ({ saved: true });
  const view = show<any>(() => PlayerSettings({ setup: { teams: { size: 100 }, saves: null, checks: {} }, reload: async () => {} }));
  const teams = inside(one(view.out, "Teams"), () => ({ size }));
  one(teams.out, "Turn").props.onChange(false);
  await settle();
  size = undefined; // What the next read of the setup says.
  teams.draw();
  one(teams.out, "Turn").props.onChange(true);
  await settle();
  expect(calls.map(({ body }) => body.teams)).toEqual([null, { size: 100 }]);
});

describe("friends in the settings", () => {
  const page = async (now: "codes" | "open" | null, ending = false) => {
    const { PlayerSettings } = await file("player-settings.tsx");
    const reload = vi.fn(async () => {});
    const view = show<any>(() => PlayerSettings({ setup: { friends: now, friends_ending: ending, saves: null, checks: {} }, reload }));
    const friends = inside(one(view.out, "Friends"));
    const pick = async (to: string) => (one(friends.out, "Pick").props.onChange(to), await settle());
    const save = async () => (one(friends.out, "form").props.onSubmit({ preventDefault() {} }), await settle());
    const closed = () => one(friends.out, "Pick").props.options.filter(({ disabled }: any) => disabled).map(({ value }: any) => value);
    return { friends, reload, pick, save, closed, asks: () => all(friends.out, ({ type }) => type?.name === "Ask") };
  };
  beforeEach(() => {
    vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} });
    answer = () => ({ saved: true });
  });

  it("saves more at once, and asks before less, because that deletes", async () => {
    const more = await page("codes");
    await more.pick("open");
    expect(calls).toEqual([]);
    await more.save();
    expect([more.asks().length, calls.map(({ body }) => body)]).toEqual([0, [{ friends: "open", check: false }]]);
    calls = [];
    const less = await page("open");
    await less.pick("codes");
    await less.save();
    expect([calls, less.asks()[0]!.props.typed]).toEqual([[], undefined]);
    less.asks()[0]!.props.onNo();
    await less.pick("off");
    await less.save();
    expect([calls, less.asks()[0]!.props.typed]).toEqual([[], "Nest"]); // All of it goes, so the name is typed.
    less.asks()[0]!.props.onYes();
    await settle();
    expect(calls.map(({ body }) => body)).toEqual([{ friends: null, check: false }]);
    expect(less.asks()).toEqual([]);
  });

  it("closes what has to wait for the old rows, and what is not for children", async () => {
    expect((await page(null)).closed()).toEqual([]);
    expect((await page(null, true)).closed()).toEqual(["codes", "open"]);
    expect((await page("codes", true)).closed()).toEqual(["open"]);
    app.for_children = true;
    expect(all((await page(null)).friends.out, ({ type }) => type === "form")).toEqual([]);
  });

  it("reads the setup again when the server says that old rows are still there", async () => {
    const { friends, reload, pick, save } = await page(null);
    answer = () => Response.json({ error: "friends_ending", message: "Still being removed." }, { status: 409 });
    await pick("codes");
    await save();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(one(friends.out, "Wrong").props.children).toBe("Still being removed.");
  });
});

it("asks before it removes a Play Games client beside the form, so that a yes does not also send the form", async () => {
  const { SignInWith } = await file("sign-in-with.tsx");
  const ids = { google: [], apple: [], play_games: ["1234567890-abc.apps.googleusercontent.com"], steam: [] };
  answer = () => ids;
  const view = show<any>(() => SignInWith({ at: "/api/studios/w" }));
  await settle();
  const play = inside(one(one(view.out, "Loaded").props.children(ids), "PlayGames"));
  one(play.out, "Button", ({ children }) => children === "Remove").props.onClick();
  await settle();
  expect(one(play.out, "Ask").props.title).toBe("Remove this client?");
  expect(() => one(one(play.out, "form"), "Ask")).toThrow();
});

it("takes sign-in IDs apart at a semicolon too, and sends the other maker's as they are", async () => {
  const { SignInWith } = await file("sign-in-with.tsx");
  const [a, b] = ["1234567890-abc123def456.apps.googleusercontent.com", "1234567891-abc123def456.apps.googleusercontent.com"];
  const ids = { google: [], apple: ["com.example.game"], play_games: [], steam: [] };
  answer = ({ method }) => (method === "PUT" ? { google: [a, b], apple: ids.apple } : ids);
  const view = show<any>(() => SignInWith({ at: "/api/studios/w" }));
  await settle();
  const google = inside(one(one(view.out, "Loaded").props.children(ids), "Ids", (props) => props.provider === "google"));
  one(google.out, "Field").props.onChange(`${a}; ${b}`);
  await settle();
  one(google.out, "form").props.onSubmit({ preventDefault() {} });
  await settle();
  expect(calls.find(({ method }) => method === "PUT")!.body).toEqual({ google: [a, b], apple: ids.apple, was: { google: [], apple: ids.apple } });
});

describe("Steam in the settings of a studio", () => {
  const KEY = "0123456789abcdef0123456789ABCDEF"; // Made up.
  const page = async (apps: number[], uses: object[] = []) => {
    const { SignInWith } = await file("sign-in-with.tsx");
    answer = () => ({ google: [], apple: [], play_games: [], steam: apps, uses });
    const view = show<any>(() => SignInWith({ at: "/api/studios/w" }));
    await settle();
    const steam = inside(one(one(view.out, "Loaded").props.children({ google: [], apple: [], play_games: [], steam: apps }), "Steam"));
    calls = [];
    const field = (label: string) => one(steam.out, "Field", (props) => props.label === label).props;
    const type = async (label: string, text: string) => (field(label).onChange(text), await settle());
    const add = async () => (one(steam.out, "form").props.onSubmit({ preventDefault() {} }), await settle());
    const press = async (words: string) => (one(steam.out, "Button", ({ children }) => [children].flat()[0] === words).props.onClick(), await settle());
    return { steam, field, type, add, press };
  };
  const refuse = (error: string, status: number) => (answer = async () => Response.json({ error, message: (await import("../worker/reasons")).REASONS[error as "steam_refused"] }, { status }));

  it("keeps the key out of sight, says each refusal, and empties the fields only after a yes", async () => {
    const { REASONS } = await import("../worker/reasons");
    const { steam, field, type, add } = await page([]);
    expect(field("Publisher key")).toMatchObject({ type: "password", autoComplete: "new-password" });
    await type("App ID", " 480 ");
    await type("Publisher key", KEY);
    for (const [why, status] of [["steam_refused", 409], ["steam_unavailable", 503], ["too_many_steam_tries", 429], ["too_many_steam_apps", 422]] as const) {
      refuse(why, status);
      await add();
      expect(one(steam.out, "Wrong").props.children).toBe(REASONS[why]);
      expect(field("Publisher key").value).toBe(KEY);
    }
    expect(calls.at(-1)).toEqual({ url: "/api/studios/w/steam", method: "PUT", body: { app_id: 480, key: KEY } });
    answer = () => ({ steam: [480] });
    void add(); // The page then reads the list again, which nobody draws here.
    await settle();
    expect([field("App ID").value, field("Publisher key").value]).toEqual(["", ""]);
  });

  it("says for each app from Steam whether one of our apps sends its scores there", async () => {
    const { steam } = await page([480, 481], [{ app: "a9", app_id: 480 }]);
    await settle();
    const lines = all(steam.out, ({ type }) => type === "li").map(({ props }) => words(props.children));
    expect(lines.find((line) => line.includes("481"))).toContain("no app sends scores to it");
    expect(lines.find((line) => line.includes("480"))).toContain("gets the scores of An app");
  });

  it("sends nothing that cannot be right", async () => {
    const { field, type, add } = await page([480]);
    await type("Publisher key", KEY);
    for (const id of ["480", "0", "4294967296", "1.5", "https://store.example/app/12"]) {
      await type("App ID", id);
      expect(field("App ID").wrong, id).toBeTruthy();
      await add();
    }
    await type("App ID", "12");
    await type("Publisher key", "too short");
    await add();
    expect(calls).toEqual([]);
  });

  it("asks before it replaces a key or removes an app", async () => {
    const { steam, type, press } = await page([480]);
    await press("Replace the key");
    expect(one(steam.out, "Ask").props.disabled).toBe(true);
    await type("New publisher key", KEY);
    one(steam.out, "Ask").props.onNo();
    await settle();
    await press("Replace the key");
    expect(one(steam.out, "Field", ({ label }) => label === "New publisher key").props.value).toBe(""); // Not kept after a no.
    await type("New publisher key", KEY);
    one(steam.out, "Ask").props.onYes();
    await settle();
    expect(calls).toContainEqual({ url: "/api/studios/w/steam", method: "PUT", body: { app_id: 480, key: KEY } });
    calls = [];
    const other = await page([480]);
    await other.press("Remove");
    expect(calls).toEqual([]);
    one(other.steam.out, "Ask").props.onYes();
    await settle();
    expect(calls).toContainEqual({ url: "/api/studios/w/steam", method: "DELETE", body: { app_id: 480 } });
  });

  it("asks about the scores first when an app of the studio sends them there", async () => {
    const { steam, press } = await page([480], [{ app_id: 480, app: "a1" }]);
    await press("Remove");
    const ask = () => one(steam.out, "Ask").props;
    expect(ask().disabled).toBe(true);
    one(steam.out, "TakeOff").props.onChange("off");
    await settle();
    expect(ask().disabled).toBe(false);
    calls = [];
    ask().onYes();
    await settle();
    expect(calls).toContainEqual({ url: "/api/studios/w/steam", method: "DELETE", body: { app_id: 480, take_off: true } });
  });

  it("counts as a sign-in on the page about privacy, and has its name in the list of changes", async () => {
    const { PrivacyPart } = await file("privacy.tsx");
    const { SAYS } = await file("changes.tsx");
    answer = ({ url }) => (url.endsWith("/sign-in") ? { google: [], apple: [], play_games: [], steam: [480] } : { state: "off" });
    const view = show<any>(() => PrivacyPart({ setup: { checks: {} }, reload: async () => {} }));
    const uses = inside(one(view.out, "Uses"));
    await settle();
    expect(all(uses.out, ({ type }) => type?.name === "Line").map(({ props }) => props.of)).toContain("sign_in");
    expect(SAYS["studio.sign_in"]("+steam:480")).toBe("Changed the ids for sign-in inside games: added the Steam app 480.");
  });
});

it("downloads the export and stays on the page, so that a refusal does not take it away", async () => {
  const { ExportButton } = await file("copies.tsx");
  const assign = vi.fn();
  const link = { click: vi.fn() } as { href?: string; download?: string; click: () => void };
  vi.stubGlobal("location", { pathname: "/app/a1/settings", assign });
  vi.stubGlobal("document", { createElement: () => link });
  answer = () => ({ fresh: true });
  const view = show<any>(() => ExportButton({ href: "/api/apps/a1/export", children: "Export the app" }));
  one(view.out, "Button").props.onClick();
  await settle();
  expect(assign).not.toHaveBeenCalled();
  expect(link).toMatchObject({ href: "/api/apps/a1/export", download: "" });
  expect(link.click).toHaveBeenCalledTimes(1);
  // Any other refusal, such as a spent limit, shows beside the button, and no file starts.
  answer = ({ url }) => (url.endsWith("?check=1") ? Response.json({ error: "over_budget", message: "The limit is used up." }, { status: 429 }) : { fresh: true });
  view.draw();
  one(view.out, "Button").props.onClick();
  await settle();
  expect(link.click).toHaveBeenCalledTimes(1);
  expect(one(view.out, "Wrong").props.children).toMatch(/^A spending limit is reached/);
});

it("takes the refusal of a studio's name away once somebody types again, and can undo it", async () => {
  const { StudioName } = await file("people.tsx");
  answer = () => Response.json({ error: "invalid", message: "This name is taken." }, { status: 400 });
  const form = show<any>(() => StudioName({ id: "w", name: "Night Owl" }));
  const name = () => one(form.out, "Field").props;
  const row = () => one(form.out, "SaveRow").props;
  expect(row().dirty).toBe(false);
  name().onChange("Day Owl");
  await settle();
  expect(row().dirty).toBe(true);
  one(form.out, "form").props.onSubmit({ preventDefault() {} });
  await settle();
  expect(name().wrong).toBe("This name is taken.");
  name().onChange("Dawn Owl");
  await settle();
  expect(name().wrong).toBeUndefined();
  row().onUndo();
  await settle();
  expect([name().value, row().dirty]).toEqual(["Night Owl", false]);
});
