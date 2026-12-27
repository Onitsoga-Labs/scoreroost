import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import * as s from "../worker/schemas";
import { type Element, all, mount, one, settle, words } from "./hooks";
import { room } from "./room";

/* The pages of what players build and share, pressed without a browser (test/hooks.ts). The server is made up: each test says what it answers. */

let app: any;
let params: Record<string, string> = {};
let query = "";
const setQuery = vi.fn();
const go = vi.fn();
const tell = vi.fn<(text: string, action?: { label: string; run: () => void }) => void>();
const reloadApp = vi.fn(async () => {});
vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hooks")).hooks }));
vi.mock("react-router", async (original) => ({
  ...(await original<object>()),
  useParams: () => params,
  useLocation: () => ({ hash: "", key: "one", pathname: "/app/a1/creations", search: "" }),
  useNavigate: () => go,
  useSearchParams: () => [new URLSearchParams(query), setQuery],
}));
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: reloadApp }) }));
vi.mock("../src/shell", () => ({ useApps: () => ({ data: { apps: [] }, reload: async () => {} }), useStudio: () => ({}), useMe: () => ({}) }));
vi.mock("../src/ui", async (original) => ({ ...(await original<object>()), useTell: () => tell }));
// By a glob, as in test/kit.test.ts: the types of a browser are not here.
const PAGES = import.meta.glob<Record<string, any>>("../src/{creations,boards,privacy}.tsx");
const page = (name = "creations") => PAGES[`../src/${name}.tsx`]!();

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
const inside = (element: Element) => show<any>(() => element.type(element.props));
const loaded = (tree: unknown, n = 0) => {
  const { from, children } = all(tree, ({ type }) => type?.name === "Loaded")[n]!.props;
  return children(from.data);
};
const buttons = (tree: unknown) => all(tree, ({ type }) => type?.name === "Button").map(({ props }) => words(props.children));
const press = (tree: unknown, label: string) => one(tree, "Button", (props) => words(props.children) === label).props.onClick({ currentTarget: null });
const sent = () => calls.filter(({ method }) => method === "POST").map(({ url, body }) => [url.replace("/api/apps/a1", ""), body]);

const ON = { from: "server", show: "after_person", contact: "https://game.example/report", tags: [], reports: 3, room_mb: 100 };
const NONE = { shown: 4, waiting: 0, held: 0, reported: 0, oldest_waiting_at: null, room_percent: 1 };
const level = (code: string, more: object = {}) => ({
  code, title: `Cave ${code}`, tags: [], version: 2, plays: 3, likes: 1, made_at: "2026-12-24T10:00:00Z", changed_at: "2026-12-24T11:00:00Z", by: null, state: "waiting", hidden: false, open: false, bytes: 5, player: "u_ann", reports: 0, reasons: {}, look: null, kept: false, ...more,
});

beforeEach(() => {
  vi.stubGlobal("document", { body: {}, activeElement: null, visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {}, getElementById: () => null });
  app = { id: "a1", name: "Nest", status: "live", test_of: null, ahead: 0, for_children: false, workspace: { id: "w", name: "Night Owl" }, may: { boards: true, manage: true, clear: true, messages: true }, boards: [] };
  [params, query, calls] = [{}, "", []];
  for (const one of [setQuery, go, tell, reloadApp]) one.mockClear();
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

describe("creations that are off", () => {
  it("say what they do, and turn on only with an address where people can report", async () => {
    let setup: object = { creations: null, creations_end_at: null };
    answer = ({ url, method }) => (method === "POST" ? { saved: true } : url.endsWith("/setup") ? setup : NONE);
    const { Creations } = await page();
    const view = show<any>(() => Creations());
    await settle();
    const first = loaded(view.out);
    expect(one(first, "Empty").props.title).toBe("Players share nothing yet");
    const settings = inside(one(first, "Settings"));
    const turn = one(settings.out, "Turn");
    expect(turn.props).toMatchObject({ needs: "creations", on: false });
    turn.props.onChange(true);
    await settle();
    expect(sent()).toEqual([]); // The switch only asks.
    const ask = () => one(settings.out, "Ask").props;
    expect(ask().disabled).toBe(true);
    one(settings.out, "Field").props.onChange(" https://game.example/report ");
    await settle();
    expect(ask().disabled).toBe(false);
    setup = { creations: ON, creations_end_at: null };
    await ask().onYes();
    expect(sent()).toEqual([["/setup", { creations: { contact: "https://game.example/report" }, check: false }]]);
    await settle();
    expect(all(loaded(view.out), ({ type }) => type?.name === "Empty")).toEqual([]);
  });

  it("give a viewer no switch, and say who can turn them on and until when the old ones stay", async () => {
    app.may = { boards: false, manage: false, clear: false, messages: true };
    let end: string | null = null;
    answer = ({ url }) => (url.endsWith("/setup") ? { creations: null, creations_end_at: end } : NONE);
    const { Creations } = await page();
    for (const [ends, title, settings] of [[null, "Players share nothing yet", 0], ["2027-01-20T00:00:00.000Z", "Creations are off", 1]] as const) {
      end = ends;
      const view = show<any>(() => Creations());
      await settle();
      const drawn = loaded(view.out);
      expect(one(drawn, "Empty").props.title).toBe(title);
      expect(words(drawn)).toContain("An owner or an admin of Night Owl can turn this on.");
      const parts = all(drawn, ({ type }) => type?.name === "Settings");
      expect(parts).toHaveLength(settings);
      if (settings) {
        const shown = inside(parts[0]!).out;
        expect(all(shown, ({ type }) => type?.name === "Turn")).toEqual([]);
        expect(words(shown)).toContain("on 2027-01-20");
      }
    }
  });
});

describe("the lists", () => {
  const now = async (counts: object, words = true, how = "after_person") => {
    const { Creations } = await page();
    answer = ({ url }) => (url.endsWith("/setup") ? { creations: { ...ON, show: how }, creations_end_at: null } : url.endsWith("/counts") ? { ...NONE, ...counts } : { creations: [], next: null });
    app.may.messages = words;
    const view = show<any>(() => Creations());
    await settle();
    return inside(one(loaded(loaded(view.out)), "Now"));
  };

  it("start with what needs a person", async () => {
    for (const [counts, how, list] of [[{ waiting: 2, reported: 1 }, "after_person", "waiting"], [{ held: 1, reported: 1 }, "at_once", "held"], [{ reported: 1 }, "at_once", "reported"], [{}, "at_once", "shown"], [{}, "after_person", "waiting"]] as const)
      expect(one((await now(counts, true, how)).out, "List").props.name).toBe(list);
    query = "state=down";
    expect(one((await now({ waiting: 2 })).out, "List").props.name).toBe("down");
    query = "state=nonsense";
    expect(one((await now({ waiting: 2 })).out, "List").props.name).toBe("waiting");
  });

  it("show a viewer who may not read messages the numbers only, and ask the server for no title", async () => {
    const { out } = await now({ waiting: 2, held: 1 }, false);
    expect(all(out, ({ type }) => ["List", "ByCode"].includes(type?.name))).toEqual([]);
    expect(words(out)).toContain("You see the numbers only.");
    expect(calls.map(({ url }) => url)).toEqual(["/api/apps/a1/setup", "/api/apps/a1/creations/counts"]);
    params = { code: "AAAAAAAA" };
    const { OneCreation } = await page();
    expect(one(show<any>(() => ({ type: "p", key: null, props: { children: OneCreation() } })).out, "Gone").props.title).toBe("You see the numbers only");
    expect(calls).toHaveLength(2);
  });

  it("show each line once over two pages, and only the answers that make sense where it stands", async () => {
    const { out } = await now({ waiting: 3 });
    answer = ({ url }) => (url.includes("cursor=c1") ? { creations: [level("B"), level("C")], next: null } : { creations: [level("A"), level("B", { state: "shown" })], next: "c1" });
    const list = inside(one(out, "List"));
    await settle();
    expect(calls.at(-1)!.url).toBe("/api/apps/a1/creations?state=waiting");
    press(loaded(list.out), "Show more");
    await settle();
    const lines = all(loaded(list.out), ({ type }) => type === "li");
    expect(lines.map(({ key }) => key)).toEqual(["A", "B", "C"]);
    expect(buttons(lines[0])).toEqual(["Let others see it", "Take down"]);
    expect(buttons(lines[1])).toEqual(["Take down"]); // It is shown, and nobody reported it.
  });

  it("send a decision with what the person saw, and a refusal reads the list again and says so at the line", async () => {
    const { out } = await now({ waiting: 1 });
    let rows = [level("A", { reasons: { hate: 2, other: 1 }, state: "held" })];
    answer = ({ method }) => (method === "POST" ? { ...rows[0], state: "shown", open: true } : { creations: rows, next: null });
    const list = inside(one(out, "List"));
    await settle();
    expect(words(all(loaded(list.out), ({ type }) => type?.name === "State"))).toContain("3 reports: hate 2, other 1");
    press(loaded(list.out), "Show it again");
    await settle();
    expect(sent()).toEqual([["/creations/decide", { code: "A", version: 2, changed_at: "2026-12-24T11:00:00Z", decision: "keep" }]]);
    expect(tell).toHaveBeenLastCalledWith("Others can see it now.");
    expect(reloadApp).toHaveBeenCalled(); // The number in the navigation.

    // Taking it down asks first, with the reason that players gave.
    press(loaded(list.out), "Take down");
    await settle();
    const ask = () => one(loaded(list.out), "Ask");
    expect(one(ask(), "Pick").props.value).toBe("hate");
    one(ask(), "Field").props.onChange("x".repeat(301));
    await settle();
    expect(ask().props.disabled).toBe(true);
    one(ask(), "Field").props.onChange(" See rule 2. ");
    await settle();
    await ask().props.onYes();
    await settle();
    expect(sent()[1]).toEqual(["/creations/decide", { code: "A", version: 2, changed_at: "2026-12-24T11:00:00Z", decision: "take_down", reason: "hate", note: "See rule 2." }]);
    expect(all(loaded(list.out), ({ type }) => type?.name === "Ask")).toEqual([]);

    // The maker changed it in the meantime.
    answer = ({ method }) => (method === "POST" ? Response.json({ error: "creation_changed", message: "x" }, { status: 409 }) : { creations: rows, next: null });
    press(loaded(list.out), "Take down");
    await settle();
    rows = [level("A", { version: 3 })];
    await ask().props.onYes();
    await settle();
    const drawn = loaded(list.out);
    expect([all(drawn, ({ type }) => type?.name === "Ask"), words(one(drawn, "Wrong"))]).toEqual([[], expect.stringMatching(/changed/i)]);
    press(drawn, "Let others see it");
    await settle();
    expect(sent().at(-1)![1]).toMatchObject({ version: 3 });
  });

  it("do not say that others see one whose maker is hidden or only kept", async () => {
    const { out } = await now({ waiting: 1 });
    for (const [more, says] of [[{}, /^It is kept\. /], [{ hidden: true }, /^It shows once/]] as const) {
      answer = ({ method }) => (method === "POST" ? level("A", { state: "shown", ...more }) : { creations: [level("A", more)], next: null });
      const list = inside(one(out, "List"));
      await settle();
      press(loaded(list.out), "Let others see it");
      await settle();
      expect(tell.mock.lastCall![0]).toMatch(says);
    }
  });

  it("have no answers in an app that is closed, or for who may not give them", async () => {
    for (const change of [{ status: "suspended" }, { may: { ...app.may, boards: false } }]) {
      const before = app;
      app = { ...app, ...change };
      const { out } = await now({ waiting: 1 });
      answer = () => ({ creations: [level("A")], next: null });
      const list = inside(one(out, "List"));
      await settle();
      expect(buttons(all(loaded(list.out), ({ type }) => type === "li"))).toEqual([]);
      app = before;
    }
  });
});

describe("one creation", () => {
  const open = async (more: object = {}) => {
    params = { code: "A" };
    const { OneCreation } = await page();
    answer = ({ method }) => (method === "POST" ? { deleted: true } : { ...level("A", more), content: "walls" });
    const view = show<any>(() => OneCreation());
    await settle();
    return inside(one(loaded(view.out), "One"));
  };

  it("is deleted only after a question", async () => {
    const view = await open();
    press(view.out, "Delete for good");
    await settle();
    expect(sent()).toEqual([]);
    const ask = one(view.out, "Ask").props;
    expect(words(ask.children)).toContain("You cannot undo it.");
    await ask.onYes();
    expect(sent()).toEqual([["/creations/delete", { code: "A" }]]);
    expect(go).toHaveBeenCalledWith("/app/a1/creations");
  });

  it("stops its maker, with a way back", async () => {
    const view = await open();
    press(view.out, "Stop this player");
    await settle();
    expect(sent()).toEqual([["/players/creations", { player: "u_ann", stop: true }]]);
    tell.mock.calls.at(-1)![1]!.run();
    await settle();
    expect(sent()[1]).toEqual(["/players/creations", { player: "u_ann", stop: false }]);
  });

  it("offers to let a maker publish again who is stopped already, and says when others cannot open it", async () => {
    const view = await open({ stopped: true, state: "shown" });
    expect(words(inside(one(view.out, "States")).out)).toContain("closed: the maker is hidden or only kept");
    press(view.out, "Let them publish again");
    await settle();
    expect(sent()).toEqual([["/players/creations", { player: "u_ann", stop: false }]]);
  });

  it("gives a member the decision, and neither the deletion nor the stop", async () => {
    app.may = { boards: true, manage: false, clear: false, messages: true };
    expect(buttons((await open()).out)).toEqual(["Download the content", "Let others see it", "Take down"]);
  });

  it("says that nothing has the code", async () => {
    params = { code: "ZZ" };
    const { OneCreation } = await page();
    answer = () => Response.json({ error: "unknown_creation", message: "x" }, { status: 404 });
    const view = show<any>(() => OneCreation());
    await settle();
    expect(view.out.props.title).toBe("No creation here");
  });
});

describe("the privacy part of the settings", () => {
  it("says before a shorter time that levels go with their maker", async () => {
    const { PrivacyPart } = await page("privacy");
    answer = ({ url }) => (url.endsWith("/counts") ? NONE : url.endsWith("/profile") ? { profile: null, left: { messages: 0, saves: 0, proofs: 0, creations: { count: 2, ends_at: "2027-01-20T00:00:00.000Z" } } } : { google: [], apple: [], play_games: [], steam: [] });
    app.for_children = true;
    const times = async (creations: object | null) => {
      const part = show<any>(() => PrivacyPart({ setup: { creations, quiet_days: 730, feedback_days: 90, ledger_days: 400, log_days: 7 }, steam: { data: { state: "off" }, reload: async () => {} }, reload: async () => {} }));
      await settle();
      const view = inside(one(part.out, "Times"));
      await settle();
      const [quiet] = all(view.out, ({ type }) => type?.name === "Num");
      quiet!.props.onChange("30");
      await settle();
      one(view.out, "form").props.onSubmit({ preventDefault: () => {} });
      await settle();
      const children = inside(one(part.out, "ForChildren"));
      await settle();
      return [quiet!.props.hint, words(one(view.out, "Ask").props.children), words(children.out)];
    };
    const [hint, asks, left] = await times(ON);
    expect(hint).toContain("plays by others do not");
    expect(asks).toContain("What they built goes too, with the scores and likes of others on it. 4 creations are shown now.");
    expect(left).toContain("From before, 2 creations of players are still here.");
    expect(left).toContain("deleted on 2027-01-20");
    expect((await times(null)).slice(0, 2).join(" ")).not.toMatch(/reation|built/);
  });
});

describe("the settings", () => {
  it("read one tag on each line", async () => {
    const { readTags } = await page();
    expect(readTags("hard: Hard levels\n\n short \n")).toEqual({ tags: [{ key: "hard", title: "Hard levels" }, { key: "short", title: "short" }] });
    for (const text of ["two words", "a: ", `a: ${"x".repeat(41)}`, "a: A\na: B", Array.from({ length: 21 }, (_, i) => `t${i}`).join("\n")]) expect(readTags(text).wrong).toBeTruthy();
  });

  it("say what the AI check of titles needs, and only while it is picked", async () => {
    const { Creations } = await page();
    answer = ({ url }) => (url.endsWith("/setup") ? { creations: ON, creations_end_at: null } : url.endsWith("/counts") ? NONE : { creations: [], next: null });
    const view = show<any>(() => Creations());
    await settle();
    const form = inside(one(inside(one(loaded(view.out), "Settings")).out, "SettingsForm"));
    const needs = () => all(form.out, ({ type }) => type?.name === "Need").map(({ props }) => props.of);
    expect(needs()).toEqual([]);
    one(form.out, "Pick", ({ label }) => label === "When others see a new one").props.onChange("after_check");
    await settle();
    expect(needs()).toEqual(["sent_checks"]);
  });

  it("come from the app with the day when the old ones go", () =>
    runInDurableObject(appObject(env, { id: "creations pages", jurisdiction: "eu" }), async (object) => {
      const save = (creations: object | null) => object.saveSetup(s.setup.parse({ creations }) as never, room(1e9));
      await save({ contact: "https://game.example/report" });
      expect(object.rules()).toMatchObject({ creations: ON, creations_end_at: null });
      expect(await object.publishCreation({ id: "ann" }, s.newCreation.parse({ title: "Cave", content: "x" }), "k1", room(1e9))).toHaveProperty("code");
      expect(object.status(room(1e9))).toMatchObject({ creations: 1 }); // The number in the navigation.
      await save(null);
      expect(object.rules()).toMatchObject({ creations: null, creations_end_at: expect.stringMatching(/T00:00:00.000Z$/) });
      expect(object.status(room(1e9))).not.toHaveProperty("creations");
    }));
});
