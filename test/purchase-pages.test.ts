import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PurchasesOfApp, Rewards } from "../worker/contract";
import { type Element, all, mount, one, settle, viewOf, words } from "./hooks";

/* The pages of purchases, pressed and drawn without a browser. The server is made up: each test says what it answers. */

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
vi.mock("react-router", async (original) => ({ ...(await original<object>()), useParams: () => params, useNavigate: () => go, useLocation: () => ({ hash: "", key: "one", pathname: `/app/a1/purchases${view && `/${view}`}`, search: "" }) }));
vi.mock("../src/app", () => ({ Words: ({ children }: { children: string }) => children, useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }) }));
vi.mock("../src/shell", () => ({ useApps: () => ({ data: { apps: [], workspaces: [{ id: "w", role: "owner" }] }, reload: async () => {} }), useStudio: () => ({}), useMe: () => ({}) }));
vi.mock("../src/tell", async (original) => ({ ...(await original<object>()), tell }));
vi.mock("../src/api", async (original) => {
  const real = await original<Record<string, any>>();
  return { ...real, useData: (path: string | null, ...rest: unknown[]) => (drawn ? { reload: async () => {}, ...(path && path in answers ? { data: answers[path] } : {}) } : real.useData(path, ...rest)) };
});

let page: any;
beforeAll(async () => void (page = await Object.values(import.meta.glob("../src/purchases.tsx"))[0]!()));

const SETUP = {
  currencies: [{ key: "gems", title: "Gems", off: false }],
  items: [],
  products: [{ key: "gems-100", title: "100 gems", description: "A small bag", icon: "star", banner: null, off: false, kind: "once", apple: "com.example.game.gems100", google: "gems_100", gives: [{ currency: "gems", amount: 100 }] }],
  purchases: { apple: ["com.example.game"], google: "com.example.game", from: "server", test: false },
} as unknown as Rewards;
const OFF = { ...SETUP, products: [], purchases: null };
const LAST: PurchasesOfApp = { on: true, today: { bought: 2, refunded: 1 }, last: [], google_key: { package: "com.example.game", wrong: null }, apple_address: "https://scores.example.com/v1/public/sr_pk_x/purchases/apple" };
const BOUGHT = { product: "gems-100", store: "google" as const, quantity: 2, bought_at: "2026-12-20T10:00:00.000Z", test: false, refunded_at: "2026-12-21T10:00:00.000Z", ends_at: null, short: [{ currency: "gems", amount: 70 }] };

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
const button = (tree: unknown, label: string) => one(tree, "Button", (props) => words(props.children).startsWith(label)).props;
const sent = () => calls.filter(({ method }) => method !== "GET");

beforeEach(() => {
  app = { id: "a1", name: "Nest", status: "live", test_of: null, for_children: false, sells: true, workspace: { id: "w", name: "Night Owl" }, may: { boards: true, manage: true, clear: true, messages: true }, boards: [] };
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
const draw = (setup?: object, last: object = LAST, open = "") => {
  [drawn, answers, view] = [true, { ...(setup && { "/api/apps/a1/setup": setup }), "/api/apps/a1/purchases": last }, open];
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(page.Purchases))).replaceAll("&#x27;", "'");
};
/** All three views after each other: what a person can reach. */
const whole = (setup: object, last: object = LAST) => ["", "+products", "+settings"].map((open) => draw(setup, last, open)).join("");

describe("the page of purchases", () => {
  it("starts with one switch and what players must know", () => {
    const html = draw(OFF, { ...LAST, on: false, google_key: null });
    expect(html).toContain("Purchases are off");
    expect(html.match(/role="switch"/g)).toHaveLength(1);
    expect(html).not.toMatch(/Bundle IDs|Key file|What's left/);
    expect(draw()).not.toContain("Purchases are off"); // Still loading.
  });

  it("shows a viewer everything, and nothing to change", () => {
    app.may = { boards: false, manage: false, clear: false, messages: false };
    const html = whole(SETUP, { ...LAST, last: [{ ...BOUGHT, player: "u_1" }] });
    for (const text of ["100 gems", "gems_100", "u_1", "refunded", "Your server", "An owner or an admin of Night Owl can"]) expect(html, text).toContain(text);
    expect(html).not.toMatch(/<form|New product|Remove|>Change/);
    expect(draw(SETUP, LAST, "+settings").match(/<input[^>]*role="switch"[^>]*>/)![0]).toContain("disabled");
  });

  it("says that nobody tried it, what a refund could not take, and who is gone", () => {
    const html = draw(SETUP, { ...LAST, last: [{ ...BOUGHT, test: true, player: null }] });
    expect(html).toContain("never been tested with a real purchase");
    expect(draw(SETUP, { ...LAST, last: [{ ...BOUGHT, player: null }] })).not.toContain("never been tested");
    expect(html).toMatch(/Used up, so not taken back:.*70.*Gems/);
    expect(html).toContain("deleted");
    expect(draw(SETUP)).toContain("No purchase yet");
    expect(draw({ ...SETUP, products: [] })).toContain("You have no product yet");
    expect(draw({ ...SETUP, products: [] }, LAST, "+products")).toContain("No product yet");
    expect(draw({ ...SETUP, products: [], currencies: [] }, LAST, "+products")).toContain("New currency");
  });

  it("names an item by its title, and offers one alone for sale", () => {
    const items = [{ key: "hat", title: "Straw hat", off: false }];
    const [product] = SETUP.products;
    const html = whole({ ...SETUP, items, products: [{ ...product, gives: [{ item: "hat", amount: 1 }] }] }, { ...LAST, last: [{ ...BOUGHT, player: "u_1", short: [{ item: "hat", amount: 1 }] }] });
    expect(html.match(/Straw hat/g)).toHaveLength(2);
    expect(draw({ ...SETUP, items, products: [], currencies: [] }, LAST, "+products")).toContain("New product");
  });

  it("keeps the products and Google's key in sight when it is off", () => {
    const html = draw({ ...SETUP, purchases: null }, { ...LAST, on: false });
    expect(html).toContain("gems_100");
    expect(html).toContain("Google's key");
    expect(html).not.toMatch(/New product|>Change|Bundle IDs/);
  });

  it("sends the news of the sandbox to the test app, and real refunds to the live one", () => {
    const stores = (setup: object = SETUP) => draw(setup, LAST, "+settings");
    expect(stores()).toMatch(/paste it for production<.*For the sandbox, paste the address of your test app/);
    expect(stores({ ...SETUP, purchases: { ...SETUP.purchases, test: true } })).toContain("paste it for production and for the sandbox<");
    app.test_of = "a0";
    expect(stores()).toMatch(/paste it for the sandbox<.*Never paste this one for production/);
  });

  it("lists what is left to do, and nothing when all is there", () => {
    const left = (settings: object, last: object = {}) => page.leftToDo({ ...SETUP, purchases: { ...SETUP.purchases, ...settings } }, { ...LAST, ...last }, "a1").map(({ says }: { says: string }) => says).join(" | ");
    expect(left({})).toBe("");
    expect(left({ apple: [], google: null })).toMatch(/^Name your game at a store[^|]*$/);
    expect(left({ apple: [] })).toContain("no bundle ID");
    expect(left({ google: null })).toContain("no package name");
    expect(left({}, { google_key: null })).toContain("Add Google's key");
    expect(left({}, { google_key: { package: "com.other", wrong: "refused" } })).toMatch(/^Google's key is for com\.other[^|]*$/);
    for (const wrong of ["refused", "no_access", "no_confirm", "unreachable"]) expect(left({}, { google_key: { package: "com.example.game", wrong } }), wrong).toContain("Google");
    expect(left({}, { apple_address: null })).toContain("public key");
    expect(page.leftToDo(OFF, LAST, "a1")).toEqual([]);
  });
});

describe("the settings", () => {
  const setting = async (setup: object = SETUP, last: object = LAST) => {
    answer = ({ method, url }) => (method === "GET" ? (url.endsWith("/setup") ? setup : url.endsWith("/purchases") ? last : { keys: [{ id: "k1", kind: "google_purchases", app: "other" }, { id: "k2", kind: "google_purchases", app: "a1" }] }) : { saved: true });
    const open = show(() => page.Purchases());
    await settle();
    const { from, children } = one(open.out, "Loaded").props;
    const tree = children(from.data);
    // While it is on, the settings are a view of their own.
    return inside(one(all(tree, ({ type }) => type?.name === "Views").length ? viewOf(tree, "+settings") : tree, "Setting"));
  };

  it("turns on at once, and off only after a question", async () => {
    const off = await setting(OFF);
    one(off.out, "Turn").props.onChange(true);
    await settle();
    expect(sent()).toMatchObject([{ body: { purchases: {}, check: false } }]);
    calls = [];
    const on = await setting();
    one(on.out, "Turn").props.onChange(false);
    await settle();
    expect(sent()).toEqual([]);
    one(on.out, "Ask").props.onYes();
    await settle();
    expect(sent()).toMatchObject([{ body: { purchases: null, check: false } }]);
  });

  it("reads the settings by no clock, and saves only what was typed", async () => {
    vi.useFakeTimers();
    try {
      let from = "server";
      const form = async () => {
        answer = ({ method, url }) => (method === "GET" ? (url.endsWith("/setup") ? { ...SETUP, purchases: { ...SETUP.purchases, from } } : url.endsWith("/purchases") ? LAST : { keys: [] }) : { saved: true });
        const open = show(() => page.Purchases());
        await vi.advanceTimersByTimeAsync(10);
        const { from: read, children } = one(open.out, "Loaded").props;
        return inside(one(inside(one(viewOf(children(read.data), "+settings"), "Setting")).out, "Stores"));
      };
      const part = await form();
      input(part.out, "Bundle IDs at Apple").onChange("com.example.two");
      from = "everyone"; // A teammate, meanwhile.
      await vi.advanceTimersByTimeAsync(120_000);
      expect(calls.filter(({ url }) => url.endsWith("/setup"))).toHaveLength(1);
      expect(input(part.out, "Bundle IDs at Apple").value).toBe("com.example.two");
      one(part.out, "form").props.onSubmit({ preventDefault: () => {} });
      await vi.advanceTimersByTimeAsync(10);
      expect(sent()[0]!.body.purchases).toEqual({ apple: ["com.example.two"], google: "com.example.game", from: "everyone", test: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks before test purchases count in the live app", async () => {
    const form = inside(one((await setting()).out, "Stores"));
    input(form.out, "Bundle IDs at Apple").onChange("com.example.game\ncom.example.two, com.example.two");
    input(form.out, "Count them in this app too").onChange(true);
    await settle();
    one(form.out, "form").props.onSubmit({ preventDefault: () => {} });
    await settle();
    expect(sent()).toEqual([]);
    one(form.out, "Ask").props.onYes();
    await settle();
    expect(sent()[0]!.body.purchases).toEqual({ apple: ["com.example.game", "com.example.two"], google: "com.example.game", from: "server", test: true });
  });

  it("takes Google's key once, hides what is typed, and forgets it after", async () => {
    const form = inside(one((await setting(SETUP, { ...LAST, google_key: null })).out, "GoogleKey"));
    const field = () => input(form.out, "Key file of the service account");
    expect([field().type, field().autoComplete]).toEqual(["password", "new-password"]);
    field().onChange('{"type": "servi');
    await settle();
    expect([field().wrong.includes("whole file"), button(form.out, "Add the key").disabled]).toEqual([true, true]);
    const file = JSON.stringify({ type: "service_account", client_email: "shop@made-up-game.iam.gserviceaccount.com" });
    field().onChange(file);
    await settle();
    one(form.out, "form").props.onSubmit({ preventDefault: () => {} });
    await settle();
    expect(sent()).toEqual([{ url: "/api/studios/w/outside-keys", method: "POST", body: { kind: "google_purchases", app: "a1", package: "com.example.game", file } }]);
    expect(field().value).toBe("");
  });

  it("removes the key of this app only, and after a question", async () => {
    const part = inside(one((await setting()).out, "GoogleKey"));
    expect(all(part.out, ({ type }) => type === "form")).toEqual([]);
    button(part.out, "Remove").onClick();
    await settle();
    expect(sent()).toEqual([]);
    one(part.out, "Ask").props.onYes();
    await settle();
    expect(sent()).toMatchObject([{ method: "DELETE", body: { id: "k2" } }]);
  });
});

describe("the form of a product", () => {
  const form = async (key?: string, setup: object = SETUP) => {
    params = key ? { key } : {};
    answer = ({ method, body }) => (method === "GET" ? setup : { saved: !body.check, products: [{ key: "x", reads: "Gives 100 gems.", result: "made" }] });
    const view = show(() => page.EditProduct());
    await settle();
    const { from, children } = one(view.out, "Loaded").props;
    return inside(children(from.data));
  };

  it("keeps what it does not show", async () => {
    const view = await form("gems-100");
    input(view.out, "How much").onChange("120");
    input(view.out, "Product ID at Google").onChange("");
    await settle();
    one(view.out, "form").props.onSubmit({ preventDefault: () => {} });
    await settle();
    const [product] = sent().find(({ body }) => body.check === false)!.body.products;
    expect(product).toEqual({ ...SETUP.products[0], google: null, gives: [{ currency: "gems", amount: 120 }] });
    expect(go).toHaveBeenCalledWith("/app/a1/purchases/+products");
  });

  it("offers what ends or moves only with an item that a player has once", async () => {
    const kinds = (view: { out: unknown }) => input(view.out, "What kind of product").options.map(({ disabled }: { disabled?: boolean }) => !disabled);
    expect(kinds(await form())).toEqual([true, false, false]);
    const view = await form(undefined, { ...SETUP, items: [{ key: "hat", title: "Hat", off: false }, { key: "wood", title: "Wood", off: false, stack: true }] });
    expect(kinds(view)).toEqual([true, true, true]);
    input(view.out, "What kind of product").onChange("subscription");
    await settle();
    expect(input(view.out, "Item").choices.map(({ value }: { value: string }) => value)).toEqual(["hat"]);
    expect(all(view.out, ({ props }) => ["How much", "Currency"].includes(props.label))).toEqual([]);
    for (const [label, value] of [["Title", "Season pass"], ["Item", "hat"], ["Product ID at Apple", "com.example.game.pass"]]) (input(view.out, label!).onChange(value), await settle());
    one(view.out, "form").props.onSubmit({ preventDefault: () => {} });
    await settle();
    expect(sent().find(({ body }) => body.check === false)!.body.products).toMatchObject([{ kind: "subscription", apple: "com.example.game.pass", google: null, gives: [{ item: "hat", amount: 1 }] }]);
  });

  it("is closed to who may not save, and while purchases are off", async () => {
    expect(words((await form(undefined, { ...SETUP, purchases: null })).out) + JSON.stringify((await form(undefined, { ...SETUP, purchases: null })).out)).toContain("Purchases are off");
    app.may = { ...app.may, manage: false };
    expect(show<any>(() => page.EditProduct()).out.props.text).toContain("does not allow");
  });
});

it("says after a deletion that marks of purchases stay", async () => {
  const { ClosedPlayers } = (await Object.values(import.meta.glob("../src/players.tsx"))[0]!()) as Record<string, any>;
  const same = { players: [{ player: "u_1", label: "Ann" }, { player: "u_2", label: "Ann#7310" }], more: false };
  answer = ({ url }) => (url.endsWith("/find") ? same : { deleted: true, purchase_marks: 2 });
  const view = show<any>(() => ClosedPlayers({ at: "/api/apps/a1", studio: "w" }));
  const seek = () => one(view.out, "Seek").props;
  seek().onType({ by: "name", text: "Ann" });
  await settle();
  seek().onFind({ by: "name", text: "Ann" });
  await settle();
  // A name that two have: the person picks, and nothing can be deleted before.
  expect(words(view.out)).toContain("2 players fit");
  expect(words(view.out)).not.toContain("Delete the player");
  all(view.out, ({ props }) => typeof props.onClick === "function")[0]!.props.onClick();
  await settle();
  expect(words(view.out)).toContain("This is Ann, with the ID u_1");
  button(view.out, "Delete the player").onClick();
  await settle();
  one(view.out, "Ask").props.onYes();
  await settle();
  expect(words(inside(one(view.out, "Elsewhere")).out)).toContain("Codes made from 2 purchases stay for up to 180 days");
});

describe("the purchases of one player", () => {
  it("are asked only where the app sells, and stay away when there are none", async () => {
    answer = () => ({ purchases: [BOUGHT] });
    app.sells = undefined;
    expect(show<any>(() => page.PurchasesOf({ player: "u_1" })).out).toBeNull();
    app.sells = true;
    const part = inside(show<any>(() => page.PurchasesOf({ player: "u_1" })).out);
    await settle();
    expect(calls).toEqual([{ url: "/api/apps/a1/players/purchases", method: "POST", body: { player: "u_1" } }]);
    expect(one(part.out, "Bought").props.list).toEqual([BOUGHT]);
    answer = () => ({ purchases: [] });
    const none = inside(show<any>(() => page.PurchasesOf({ player: "u_2" })).out);
    await settle();
    expect(none.out).toBeNull();
  });
});
