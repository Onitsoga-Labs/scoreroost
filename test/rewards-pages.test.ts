import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Element, all, mount, one, settle, viewOf, words } from "./hooks";

/* The views of the rewards and the templates, pressed without a browser (test/hooks.ts). The server is made up. */

let app: any;
let path = "/app/a1/rewards";
vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hooks")).hooks }));
vi.mock("react-router", async (original) => ({ ...(await original<object>()), useParams: () => ({}), useLocation: () => ({ hash: "", key: "one", pathname: path, search: "" }), useNavigate: () => () => {} }));
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }), Words: () => null, SendAction: () => null, Sample: () => null, useFirst: () => ({}), why: () => "" }));
vi.mock("../src/shell", () => ({ useApps: () => ({ data: { apps: [] }, reload: async () => {} }), useStudio: () => ({}), useMe: () => ({}) }));
vi.mock("../src/tell", async (original) => ({ ...(await original<object>()), tell: () => {} }));

// By a glob, as in test/kit.test.ts: the types of a browser are not here.
const PAGES = import.meta.glob<Record<string, any>>("../src/{rewards,templates}.tsx");
const page = (name: string) => PAGES[`../src/${name}.tsx`]!();

const streak = { key: "days", title: "Daily dives", off: false, on: "dive", every: "day", day_starts: 0, freezes: { start: 1, max: 2, earn_every: 0 }, warn_before: 0, days_off: [], unchecked: false, description: null, icon: null, banner: null, reads: "One dive a day.", held: false };
let setup: any;
let posts: any[];
const views: { end: () => void }[] = [];
const show = (run: () => any) => {
  const view = mount<any>(run);
  views.push(view);
  return view;
};
const inside = (element: Element) => show(() => element.type(element.props));

beforeEach(() => {
  vi.stubGlobal("document", { body: {}, activeElement: null, visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {}, getElementById: () => null, querySelector: () => null });
  app = { id: "a1", name: "Nest", status: "live", test_of: null, ahead: 0, for_children: false, workspace: { id: "w", name: "Night Owl" }, may: { boards: true, manage: true, clear: true }, boards: [] };
  path = "/app/a1/rewards";
  setup = { streaks: [streak], currencies: [], goals: [], counters: [], rules: [], leagues: [], items: [], flow: [] };
  posts = [];
  vi.stubGlobal("fetch", async (_: string, init: { method: string; body?: string }) => {
    if (init.method === "GET") return Response.json(setup);
    const body = JSON.parse(init.body!);
    posts.push(body);
    return Response.json({ counters: body.counters?.map(() => ({ result: "created" })), rules: body.rules?.map(() => ({ result: "created" })) });
  });
});
afterEach(() => {
  for (const view of views.splice(0)) view.end();
  vi.unstubAllGlobals();
});

const open = async () => {
  const { Rewards } = await page("rewards");
  const view = show(() => Rewards());
  await settle();
  const { from, children } = one(view.out, "Loaded").props;
  const kinds = inside(one(children(from.data), "Kinds"));
  return { view, kinds };
};

describe("the views of the rewards", () => {
  it("count each kind, and lead from the overview to all of them", async () => {
    const { kinds } = await open();
    expect(one(kinds.out, "Views").props.of).toMatchObject({ streaks: 1, goals: undefined });
    const overview = inside(viewOf(kinds.out));
    const tally = inside(one(overview.out, "Tally"));
    expect(all(tally.out, ({ type }) => type === "li")).toHaveLength(6);
    expect(words(tally.out)).toContain("Daily dives");
    expect(one(overview.out, "Playing")).toBeTruthy();
  });

  it("say on an empty kind what it is for, with an example and one button", async () => {
    const { kinds } = await open();
    const empty = inside(viewOf(kinds.out, "counters"));
    expect(one(empty.out, "Empty").props.title).toBe("No counters yet");
    expect(words(empty.out)).toContain("For example.");
    expect(one(empty.out, "Go").props.to).toBe("/app/a1/rewards/counters/+new");
    app.may = { boards: false, manage: false, clear: false };
    const viewer = inside(viewOf((await open()).kinds.out, "counters"));
    expect(all(viewer.out, ({ type }) => type?.name === "Go")).toEqual([]);
    expect(words(viewer.out)).toContain("can make one");
  });

  it("make what the open view lists with the button at the head", async () => {
    path = "/app/a1/rewards/streaks";
    const { view } = await open();
    expect(view.out.props.action.props.to).toBe("/app/a1/rewards/streaks/+new");
    path = "/app/a1/rewards/leagues"; // Empty: its own button stands in the middle.
    expect((await open()).view.out.props.action).toBe(false);
  });

  it("say that the levels of an achievement hold the same players, and that a quest counts every time", async () => {
    const goal = (key: string, more: object) => ({ ...streak, key, title: key, steps: [{ on: "dive", count: 1 }], gives: [], for: "player", resets: "never", levels: null, after: [], starts: null, ends: null, secret: false, freeze: null, daily_draw: false, ...more });
    setup.goals = [
      goal("deep", { levels: [1, 10], players: [{ level: 1, count: 30 }, { level: 2, count: 26 }] }),
      goal("today", { resets: "day", players: [{ level: 1, count: 1 }] }),
    ];
    const { kinds } = await open();
    const rows = all(inside(viewOf(kinds.out, "goals")).out, ({ type }) => type?.name === "Reward").map((row) => words(inside(row).out));
    expect(rows[0]).toContain("30 players reached level 1, 26 level 2.");
    expect(rows[1]).toContain("1 player has done it at least once.");
  });

  it("show how the made-up player stands only once it took a step", async () => {
    const { kinds } = await open();
    const play = (steps: unknown[]) => ({ steps, now: { currencies: [] }, shown: undefined });
    const rows = (steps: unknown[]) => {
      const list = inside({ ...viewOf(kinds.out, "streaks"), props: { ...viewOf(kinds.out, "streaks").props, play: play(steps) } });
      return one(list.out, "Reward").props.play;
    };
    expect(rows([])).toBeUndefined();
    expect(rows([{ day: true }])).toBeTruthy();
  });
});

describe("a template with a key that the app has", () => {
  it("asks for another key only after its button, and saves with it", async () => {
    setup.counters = [{ key: "energy" }];
    const { default: Templates } = await page("templates");
    const view = show(() => Templates());
    await settle();
    const { from, children } = one(view.out, "Loaded").props;
    const energy = all(children(from.data), ({ type }) => type?.name === "One").find(({ props }) => props.template.setup.counters?.some(({ key }: { key: string }) => key === "energy"))!;
    const line = inside(energy);
    const submit = () => one(line.out, "form").props.onSubmit({ preventDefault: () => {} });
    expect(all(line.out, ({ type }) => type?.name === "Field")).toEqual([]);
    submit();
    await settle();
    expect(posts).toEqual([]);
    one(line.out, "Field").props.onChange("stamina");
    await settle();
    submit();
    await settle();
    expect(posts.at(-1).counters[0].key).toBe("stamina");
  });
});
