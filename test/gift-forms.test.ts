import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakedAt, fitsThen, fromEffect, toEffect } from "../src/setup-form";
import { all, mount, one, settle, words } from "./hooks";

/* The forms that can give an item: an achievement, a rule and the prizes of a board. Pressed without a browser (test/hooks.ts), with a made-up server. */

let app: any;
let params: Record<string, string> = {};
vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hooks")).hooks }));
vi.mock("react-router", async (original) => ({ ...(await original<object>()), useParams: () => params, useLocation: () => ({ hash: "", key: "one", pathname: "/app/a1", search: "" }), useNavigate: () => () => {}, useSearchParams: () => [new URLSearchParams(), () => {}] }));
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }), Words: () => null, SendAction: () => null, Sample: () => null, useFirst: () => ({}), why: () => "" }));
vi.mock("../src/shell", () => ({ useApps: () => ({ data: { apps: [] }, reload: async () => {} }), useStudio: () => ({}), useMe: () => ({}) }));
vi.mock("../src/ui", async (original) => ({ ...(await original<object>()), useTell: () => () => {} }));

// By a glob, as in test/kit.test.ts: the types of a browser are not here.
const PAGES = import.meta.glob<Record<string, any>>("../src/{boards,gift-picker,rewards}.tsx");
const page = (name: string) => PAGES[`../src/${name}.tsx`]!();

const item = (key: string, title: string, more: object = {}) => ({ key, title, description: null, icon: "https://a.example/icons/crown.svg", banner: null, stack: false, off: false, ...more });
const ITEMS = [item("hat", "Red hat"), item("pack", "Starter pack", { holds: [{ item: "hat", amount: 1 }, { currency: "coins", amount: 50 }] }), item("old", "Old scarf", { off: true })];
const goal = { key: "first", title: "First win", off: false, description: null, icon: null, banner: null, steps: [{ on: "win", count: 1 }], levels: null, secret: false, after: [], starts: null, ends: null, for: "player", gives: [{ currency: "coins", amount: 5 }, { item: "hat", amount: 1 }], freeze: null, resets: "never", unchecked: false, daily_draw: false, steam: null, reads: "", held: false, players: [] };
const rule = { key: "bonus", title: "Bonus", off: false, on: "win", when: null, once: "ever", do: [{ item: "hat", amount: 2 }], trial: false, reads: "", held: false, tried: null };
let setup: any;
let posts: any[];
const views: { end: () => void }[] = [];
const inside = (element: any) => {
  const view = mount<any>(() => element.type(element.props));
  views.push(view);
  return view;
};
beforeEach(() => {
  const nothing = { focus: () => {} };
  vi.stubGlobal("document", { body: nothing, activeElement: nothing, visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {}, getElementById: () => null, querySelector: () => null });
  app = { id: "a1", name: "Nest", status: "live", ahead: 0, for_children: false, workspace: { id: "w", name: "Night Owl" }, may: { boards: true, manage: true, clear: true }, boards: [] };
  setup = { streaks: [], currencies: [{ key: "coins", title: "Coins", off: false, icon: null, levels: null, earn: [] }], goals: [goal], counters: [], rules: [rule], leagues: [], segments: [], ladders: [], templates: [], messages: null, items: ITEMS, daily_draw_size: 3 };
  posts = [];
  vi.stubGlobal("fetch", async (_: string, init: { method: string; body?: string }) => {
    if (init.method !== "GET") posts.push(JSON.parse(init.body!));
    return Response.json(init.method === "GET" ? setup : { boards: [{ reads: "" }] });
  });
});
afterEach(() => {
  for (const view of views.splice(0)) view.end();
  vi.unstubAllGlobals();
});

const reward = async (kind: string, key: string) => {
  params = { kind, key };
  const { EditReward } = await page("rewards");
  const outer = mount<any>(() => EditReward());
  views.push(outer);
  await settle();
  const { from, children } = one(outer.out, "Loaded").props;
  const form = inside(children(from.data));
  const sheet = () => one(form.out, "Sheet").props;
  return { sheet, body: () => (typeof sheet().children === "function" ? sheet().children(undefined) : sheet().children) };
};
const input = (tree: unknown, label: string) => all(tree, ({ props }) => props.label === label)[0]!.props;

describe("the form of an achievement", () => {
  it("keeps what it gives, and gives an item and a bundle", async () => {
    const { sheet, body } = await reward("goals", "first");
    expect(sheet().item.gives).toEqual(goal.gives);
    const gifts = () => one(body(), "Gifts").props;
    expect([gifts().bundles, gifts().most]).toEqual([true, 5]);
    gifts().onChange([{ kind: "item", key: "pack", amount: "1" }]);
    await settle();
    expect(sheet().item.gives).toEqual([{ item: "pack", amount: 1 }]);
    gifts().onChange([{ kind: "item", key: "", amount: "1" }]);
    await settle();
    expect([sheet().item, sheet().needs]).toEqual([null, "Say what it gives, and how much."]);
    gifts().onChange([]);
    await settle();
    expect(sheet().item.gives).toEqual([]);
  });

  it("gives nothing when the game sends the action itself, and says where the server refused it", async () => {
    const { body } = await reward("goals", "first");
    one(body(), "Sender").props.onChange(true);
    await settle();
    expect(one(body(), "Gifts").props.refused).toContain("can't give points or items");
    one(body(), "Gifts").props.onChange([]);
    await settle();
    expect(all(body(), ({ type }) => type?.name === "Gifts")).toEqual([]);
    for (const name of ["item.hat", "balance.coins"]) expect(fakedAt({ code: "unchecked_pays", goal: "first", name }, { list: "goals", key: "first" }, setup)).toMatchObject({ at: "gives" });
  });
});

describe("the form of a rule", () => {
  it("keeps the item that it gives, and takes another one", async () => {
    const { sheet, body } = await reward("rules", "bonus");
    expect(sheet().item.do).toEqual(rule.do);
    const effect = inside(one(body(), "Effect"));
    const gift = one(effect.out, "OneGift").props;
    expect([gift.value, gift.bundles, gift.most]).toEqual([{ kind: "item", key: "hat", amount: "2" }, true, 1000]);
    gift.onChange({ key: "pack" });
    gift.onChange({ amount: "1" });
    await settle();
    expect(sheet().item.do).toEqual([{ item: "pack", amount: 1 }]);
  });

  it("takes as many as the server does", () => {
    const then = fromEffect({ item: "hat", amount: 3 });
    expect([toEffect(then), then.kind]).toEqual([{ item: "hat", amount: 3 }, "item"]);
    expect(["1", "1000", "0", "1001", "-1", "amount", ""].map((by) => fitsThen({ ...then, by }, []))).toEqual([true, true, false, false, false, false, false]);
    expect(fitsThen({ ...then, item: "" }, [])).toBe(false);
  });
});

describe("the prizes of a board", () => {
  const board = { key: "daily", title: "Daily", mode: "best", order: "high", period: "day", opens_before: 0, closes_after: 0, ties: "shared", shown: { as: "number", decimals: 0, unit: null }, prizes: [{ to: 1, item: "hat", amount: 1 }, { to: 3, currency: "coins", amount: 5 }], locked: false, reads: "" };
  it("keep an item, and can be a bundle", async () => {
    app.boards = [board];
    params = { board: "daily" };
    const { EditBoard } = await page("boards");
    const form = inside(EditBoard());
    const save = async () => {
      posts = [];
      one(form.out, "form").props.onSubmit({ preventDefault: () => {} });
      await settle();
      return posts.find(({ check }) => check === false)?.boards[0].prizes;
    };
    expect(await save()).toEqual(board.prizes);
    const prizes = () => {
      const fields = inside(one(form.out, "PrizeFields"));
      return settle().then(() => { const { from, children } = one(fields.out, "Loaded").props; return children(from.data); });
    };
    const gifts = all(await prizes(), ({ type }) => type?.name === "OneGift");
    expect(gifts.map(({ props }) => props.value.key)).toEqual(["hat", "coins"]);
    gifts[1]!.props.onChange({ kind: "item", key: "" });
    await settle();
    expect(await save()).toBeUndefined(); // It names nothing yet.
    all(await prizes(), ({ type }) => type?.name === "OneGift")[1]!.props.onChange({ key: "pack", amount: "1" });
    await settle();
    expect(await save()).toEqual([{ to: 1, item: "hat", amount: 1 }, { to: 3, item: "pack", amount: 1 }]);
  });
});

describe("one thing in the picker", () => {
  it("shows its picture, what a bundle holds, and offers nothing that is off or can't stand here", async () => {
    const { OneGift } = await page("gift-picker");
    const draw = (props: object) => inside({ type: OneGift, props: { goods: setup, kinds: ["currency", "item"], bundles: true, onChange: () => {}, ...props } }).out;
    const bundle = draw({ value: { kind: "item", key: "pack", amount: "1" } });
    expect(one(bundle, "Token").props.icon).toBe("crown");
    expect(words(bundle)).toContain("A bundle with 1 Red hat, 50 Coins");
    const choices = (tree: unknown) => one(tree, "Suggest").props.choices.map(({ value }: { value: string }) => value);
    expect(choices(bundle)).toEqual(["hat", "pack"]);
    expect(choices(draw({ bundles: false, value: { kind: "item", key: "", amount: "1" } }))).toEqual(["hat"]);
    expect(words(draw({ value: { kind: "item", key: "old", amount: "1" } }))).toContain("Old scarf");
    expect(input(draw({ value: { kind: "item", key: "gone", amount: "1" } }), "Which item").wrong).toContain("no item with that key");
    expect(all(draw({ kinds: ["item"], value: { kind: "item", key: "hat", amount: "1" } }), ({ type }) => type?.name === "Pick")).toEqual([]);
  });
});
