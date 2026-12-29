import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Element, all, mount, one, settle, words } from "./hooks";

/* The pages of players and of one board, pressed without a browser (test/hooks.ts). The server is made up: each test says what it answers. */

let app: any;
let query = "";
let calls: { url: string; body: any }[];
let answer: (call: { url: string; body: any }) => unknown;
vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hooks")).hooks }));
vi.mock("react-router", async (original) => ({
  ...(await original<object>()),
  useParams: () => ({ board: "best" }),
  useLocation: () => ({ hash: "#u_1", key: "one", pathname: "/app/a1", search: "" }),
  useNavigate: () => () => {},
  useSearchParams: () => [new URLSearchParams(query), () => {}],
}));
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }), Words: () => null, SendAction: () => null, Sample: () => null, useFirst: () => ({}), why: () => "", short: (time: string) => time }));
vi.mock("../src/shell", () => ({ useApps: () => ({ data: { apps: [] } }), useStudio: () => ({}), useMe: () => ({}) }));
const tell = vi.fn();
vi.mock("../src/tell", async (original) => ({ ...(await original<object>()), tell, tellProblem: tell, tellFailure: tell }));

const PAGES = import.meta.glob<Record<string, any>>("../src/{boards,players,progress}.tsx");
const page = (name: string) => PAGES[`../src/${name}.tsx`]!();
const views: { end: () => void }[] = [];
const show = <T>(run: () => T) => {
  const view = mount(run);
  views.push(view);
  return view;
};
const inside = (element: Element) => show<any>(() => element.type(element.props));
const names = (tree: unknown) => all(tree, ({ type }) => typeof type === "function").map(({ type }) => type.name);

beforeEach(() => {
  vi.stubGlobal("document", { body: {}, activeElement: null, visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {}, getElementById: () => null });
  app = { id: "a1", name: "Nest", status: "live", test_of: null, ahead: 0, for_children: false, workspace: { id: "w", name: "Night Owl" }, may: { boards: true, manage: true, clear: true, messages: true }, boards: [] };
  query = "";
  tell.mockClear();
  calls = [];
  vi.stubGlobal("fetch", async (url: string, init: { body?: string }) => {
    const call = { url, body: init.body && JSON.parse(init.body) };
    calls.push(call);
    const said = await answer(call);
    return said instanceof Response ? said : Response.json(said);
  });
});
afterEach(() => {
  vi.useRealTimers();
  for (const view of views.splice(0)) view.end();
  vi.unstubAllGlobals();
});

const BOARD = { key: "best", title: "Best", mode: "best", order: "high", period: "all", opens_before: 0, closes_after: 0, shown: { as: "number", decimals: 0, unit: null }, prizes: [], reads: "" };

describe("the views of a board", () => {
  const places = async (view: string, more: object = {}) => {
    app.boards = [{ ...BOARD, ...more }];
    query = view && `view=${view}`;
    const { BoardPage } = await page("boards");
    return inside(one(show(() => BoardPage()).out, "Places"));
  };

  it("read only what the open one shows", async () => {
    answer = ({ url }) => (url.includes("/periods") ? { periods: [], next: null } : { list: [], of: 0, next: null });
    const past = await places("past", { period: "day" });
    await settle();
    expect(names(past.out)).toContain("Past");
    expect(names(past.out)).not.toContain("Perch");
    expect(calls.filter(({ url }) => url.includes("/top"))).toEqual([]);
    expect(names((await places("", { period: "day" })).out)).toContain("Perch");
  });

  it("read an archived board once, and an open one or one with a window again", async () => {
    answer = () => ({ list: [], of: 0, next: null });
    vi.useFakeTimers();
    const reads = async (more: object) => {
      calls = [];
      const view = await places("", more);
      await vi.advanceTimersByTimeAsync(59_000);
      view.end();
      return calls.filter(({ url }) => url.includes("/top")).length;
    };
    expect(await reads({ archived: true })).toBe(1);
    expect(await reads({})).toBeGreaterThan(1);
    expect(await reads({ archived: true, period: "last_7_days" })).toBeGreaterThan(1);
  });
});

describe("the search for players", () => {
  const player = (id: string) => ({ player: id });
  const nobody = () => Response.json({ error: "no_player", message: "There is no such player." }, { status: 404 });

  it("asks for the id and the name at once, and shows each player once", async () => {
    const { lookFor } = await page("players");
    answer = ({ body }) => (body.name ? { players: [player("ann"), player("bob")], more: false } : { players: [player("bob"), player("cat")], more: true });
    expect(await lookFor("/api/apps/a1/players", "an")).toEqual({ players: [player("ann"), player("bob"), player("cat")], more: true });
    expect(calls.map(({ body }) => body)).toEqual([{ player: "an" }, { name: "an" }]);
  });

  it("opens the one with exactly this id, and finds nobody without an error", async () => {
    const { lookFor } = await page("players");
    answer = ({ body }) => (body.name ? { players: [player("bob")], more: false } : player("ann"));
    expect(await lookFor("/api/apps/a1/players", "ann")).toEqual(player("ann"));
    answer = nobody;
    expect(await lookFor("/api/apps/a1/players", "ann")).toMatchObject({ players: [] });
    answer = () => Response.json({ error: "slow_down", message: "Wait." }, { status: 429 });
    await expect(lookFor("/api/apps/a1/players", "ann")).rejects.toMatchObject({ code: "slow_down" });
  });
});

describe("one player", () => {
  it("who is not there is said on the page only", async () => {
    const { Players } = await page("players");
    answer = () => Response.json({ error: "no_player", message: "Nothing is stored." }, { status: 404 });
    const view = inside(one(show(() => Players()).out, "Player"));
    await settle();
    expect(one(view.out, "Empty").props.title).toBe("Nobody has this ID");
    expect(tell).not.toHaveBeenCalled();
  });
});

describe("the history of a currency", () => {
  it("tries the same lines again after a failed Show more, and the first ones after a failed read", async () => {
    const { History } = await page("progress");
    const line = (id: string) => ({ id, amount: 1, balance: 1, reason: "event", at: "2026-12-24T10:00:00.000Z" });
    const wrong = () => Response.json({ error: "unavailable", message: "Not now." }, { status: 503 });
    let latest = 1;
    const view = show<any>(() => History({ player: "ann", currency: "coins", title: "Coins", latest }));
    const retry = async () => (one(view.out, "Trouble").props.retry(), await settle());
    answer = () => ({ lines: [line("a")], next: "c1" });
    view.out.props.onToggle({ currentTarget: { open: true } });
    await settle();
    answer = wrong;
    one(view.out, "Button", ({ children }) => words(children).includes("Show more")).props.onClick();
    await settle();
    answer = () => ({ lines: [line("b")], next: null });
    await retry();
    expect(calls.map(({ body }) => body.from)).toEqual([undefined, "c1", "c1"]);
    expect(all(view.out, ({ type }) => type === "li")).toHaveLength(2);

    answer = wrong;
    latest = 2;
    view.draw();
    await settle();
    await retry();
    expect(calls.slice(3).map(({ body }) => body.from)).toEqual([undefined, undefined]);
  });
});
