import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GiftBatch, ItemLine, ItemsPage } from "../worker/contract";
import { type Element, all, mount, one, settle, words } from "./hooks";

/* The pages of items and gift codes, pressed without a browser (test/hooks.ts). The server is made up: each test says what it answers. */

let app: any;
let params: Record<string, string> = {};
const went = vi.fn();
const tell = vi.fn<(text: string, action?: { label: string; run: () => void }) => void>();
vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hooks")).hooks }));
vi.mock("react-router", async (original) => ({ ...(await original<object>()), useParams: () => params, useLocation: () => ({ hash: "", key: "one", pathname: "/app/a1", search: "" }), useNavigate: () => went }));
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }), Words: () => null, SendAction: () => null, Sample: () => null, useFirst: () => ({}), why: () => "" }));
vi.mock("../src/shell", () => ({ useApps: () => ({ data: { apps: [] }, reload: async () => {} }), useStudio: () => ({}), useMe: () => ({}) }));
vi.mock("../src/tell", async (original) => ({ ...(await original<object>()), tell }));

// By a glob, as in test/kit.test.ts: the types of a browser are not here.
const PAGES = import.meta.glob<Record<string, any>>("../src/{items,gift-codes}.tsx");
const page = (name: string) => PAGES[`../src/${name}.tsx`]!();

type Call = { url: string; method: string; body: any };
let calls: Call[];
let said: Record<string, unknown>; // The answers, by the end of the address.
const views: { end: () => void }[] = [];
const show = (run: () => any) => {
  const view = mount<any>(run);
  views.push(view);
  return view;
};
/** The component of an element that a page drew, shown by itself. */
const inside = (element: Element) => show(() => element.type(element.props));
/** What a `Loaded` shows once its answer is there. */
const loaded = (tree: unknown) => {
  const { from, children } = one(tree, "Loaded").props;
  return children(from.data);
};
const has = (tree: unknown, name: string) => all(tree, ({ type }) => (typeof type === "string" ? type : type?.name) === name).length > 0;
const field = (tree: unknown, label: string) => all(tree, ({ props }) => props.label === label && !!props.onChange)[0]!.props;
const posts = () => calls.filter(({ method }) => method !== "GET");

const item = (key: string, more: Partial<ItemLine> = {}): ItemLine => ({ key, title: key, description: null, icon: "https://a.example/icons/treasure-chest.svg", banner: null, kind: null, stack: false, most: 1, slots: [], price: null, starts: null, ends: null, secret: false, off: false, ...more }) as ItemLine;
const HAT = item("red-hat", { title: "Red hat", slots: ["hat"], price: { currency: "coins", amount: 200 } });
const POTION = item("potion", { title: "Potion", stack: true, most: 99 });
const PACK = item("pack", { title: "Pack", holds: [{ item: "potion", amount: 5 }] } as Partial<ItemLine>);
const listed = (items: ItemLine[], item_use: ItemsPage["item_use"] = null): ItemsPage => ({ items, items_owned: 3, item_use });
const SETUP = { currencies: [{ key: "coins", title: "Coins", off: false }], goals: [{ key: "win", title: "First win", for: "player", unchecked: false, off: false }] };
const batch = (more: Partial<GiftBatch> = {}): GiftBatch => ({ key: "news", title: "Newsletter", gives: [{ currency: "coins", amount: 100 }], shared: false, most: null, from: "server", starts: null, ends: "2099-01-01T00:00:00.000Z", used: 0, made: 0, left: 0, ...more }) as GiftBatch;

beforeEach(() => {
  vi.stubGlobal("document", { body: {}, activeElement: null, visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {}, getElementById: () => null, querySelector: () => null });
  app = { id: "a1", name: "Nest", status: "live", test_of: null, ahead: 0, for_children: false, workspace: { id: "w", name: "Night Owl" }, may: { boards: true, manage: true, clear: true }, boards: [] };
  params = {};
  calls = [];
  said = { "/items": listed([HAT, POTION, PACK]), "/setup": { ...SETUP, items: [HAT, POTION, PACK] }, "/gift-codes": { batches: [] } };
  tell.mockClear();
  went.mockClear();
  vi.stubGlobal("fetch", async (url: string, init: { method: string; body?: unknown }) => {
    calls.push({ url, method: init.method, body: typeof init.body === "string" ? JSON.parse(init.body) : undefined });
    const end = Object.keys(said).filter((end) => url.endsWith(end)).sort((a, b) => b.length - a.length)[0];
    const answer = end && said[end];
    return answer instanceof Response ? answer.clone() : Response.json(answer ?? { error: "not_found", message: "No." }, { status: answer ? 200 : 404 });
  });
});
afterEach(() => {
  for (const view of views.splice(0)) view.end();
  vi.unstubAllGlobals();
});

describe("the page of items", () => {
  const open = async () => {
    const { Items } = await page("items");
    const view = show(() => Items());
    await settle();
    return view;
  };

  it("starts with one button for whoever may, and with a reason for whoever may not", async () => {
    said["/items"] = listed([]);
    const full = loaded((await open()).out);
    expect(one(full, "Empty").props.title).toBe("No items yet");
    expect(one(full, "Go").props.to).toBe("+new");
    expect(one(full, "Need").props.of).toBe("items");
    app.may = { boards: false, manage: false, clear: false };
    const viewer = loaded((await open()).out);
    expect(has(viewer, "Go")).toBe(false);
    expect(words(viewer)).toContain("An owner, an admin or a member of Night Owl can change items.");
  });

  it("shows the price in the currency of the game, what a bundle holds, and no way to change anything for a viewer", async () => {
    const list = inside(one(loaded((await open()).out), "List"));
    expect(words(list.out)).toContain("200 Coins");
    expect(words(list.out)).toContain("5 Potion");
    expect(words(list.out)).toContain("not for sale");
    expect(all(list.out, ({ type }) => type?.name === "Go")).toHaveLength(3);
    app.may = { boards: false, manage: false, clear: false };
    expect(has(inside(one(loaded((await open()).out), "List")).out, "Go")).toBe(false);
  });

  it("says how many players own each item, asks for it once, and not while nobody owns anything", async () => {
    said["/items/owners"] = { owners: { potion: 1204 } };
    const list = inside(one(loaded((await open()).out), "List"));
    const cells = all(list.out, ({ props }) => props["data-name"] === "Players").map(({ props }) => words(props.children));
    expect(cells).toEqual(["0", "1,204", "none"]); // Nobody owns a bundle.
    expect(calls.filter(({ url }) => url.endsWith("/items/owners"))).toHaveLength(1);
    calls = [];
    said["/items"] = { ...listed([HAT]), items_owned: 0 };
    expect(all(inside(one(loaded((await open()).out), "List")).out, ({ props }) => props["data-name"] === "Players")).toEqual([]);
    expect(calls.some(({ url }) => url.endsWith("/items/owners"))).toBe(false);
  });

  it("keeps a member away from items that the game can use", async () => {
    app.may.manage = false;
    expect(has((await open()).out.props.action, "Go")).toBe(true);
    said["/items"] = listed([HAT], { from: "signed_in", show: false });
    const view = await open();
    expect(has(view.out.props.action, "Go")).toBe(false);
    expect(words(inside(one(loaded(view.out), "List")).out)).toContain("only an owner or an admin");
  });

  it("lets the game use items with one press, asks before others see what is worn, and saves null when both are off", async () => {
    const view = await open();
    const use = inside(one(loaded(view.out), "InGame"));
    const turn = (id: string) => one(use.out, "Turn", (props) => props.id === id).props;
    turn("use").onChange(true);
    await settle();
    expect(posts().at(-1)!.body).toEqual({ item_use: { from: "signed_in", show: false }, check: false });
    turn("show").onChange(true);
    await settle();
    expect(posts()).toHaveLength(1);
    one(use.out, "Ask").props.onYes();
    await settle();
    expect(posts().at(-1)!.body.item_use).toEqual({ from: "server", show: true });
    turn("use").onChange(false);
    await settle();
    expect(posts().at(-1)!.body.item_use).toBeNull();
    app.may.manage = false;
    use.draw();
    expect([turn("use").disabled, turn("show").disabled]).toEqual([true, true]);
  });
});

describe("the form of an item", () => {
  const open = async (key?: string) => {
    params = key ? { key } : {};
    said["/a1/setup"] = { ...SETUP, items: [{ key: "x", reads: "A thing.", result: "created" }] };
    const { EditItem } = await page("items");
    const view = show(() => EditItem());
    await settle();
    return inside(one(loaded(view.out), "Form"));
  };
  const save = async (form: any) => {
    await new Promise((done) => setTimeout(done, 300)); // The check waits until the person stops typing.
    await settle();
    one(form.out, "form").props.onSubmit({ preventDefault: () => {} });
    await settle();
    return posts().at(-1)!.body;
  };

  it("saves an item as it is when nothing changed", async () => {
    const body = await save(await open("red-hat"));
    expect(body.check).toBe(false);
    expect(body.items[0]).toMatchObject({ key: "red-hat", title: "Red hat", icon: null, stack: false, slots: ["hat"], price: { currency: "coins", amount: 200 }, starts: null, ends: null, secret: false, off: false });
    expect(went).toHaveBeenCalledWith("/app/a1/items#item-red-hat");
  });

  it("gives an item several places", async () => {
    const form = await open("red-hat");
    one(form.out, "Suggest", (props: any) => props.label === "Place").props.onChange("hat");
    await settle();
    const add = () => one(form.out, "Button", (props: any) => props.icon === "plus").props;
    vi.stubGlobal("document", { querySelectorAll: () => [] });
    add().onClick();
    await settle();
    one(form.out, "Suggest", (props: any) => props.label === "Place 2").props.onChange("car");
    await settle();
    const sent = (await save(form)).items[0];
    expect(sent.slots).toEqual(["hat", "car"]);
  });

  it("makes a bundle, without what a bundle can't have, and refuses the same thing twice", async () => {
    const form = await open("pack");
    const gifts = () => one(form.out, "Gifts").props;
    expect(gifts().goods.items.map(({ key }: ItemLine) => key)).not.toContain("pack");
    gifts().onChange([...gifts().drafts, { kind: "item", key: "potion", amount: "1" }]);
    await settle();
    expect(one(form.out, "SaveRow").props.disabled).toBe(true);
    gifts().onChange([{ kind: "item", key: "potion", amount: "3" }, { kind: "currency", key: "coins", amount: "50" }]);
    await settle();
    const sent = (await save(form)).items[0];
    expect(sent.holds).toEqual([{ item: "potion", amount: 3 }, { currency: "coins", amount: 50 }]);
    for (const no of ["stack", "most", "slot"]) expect(sent).not.toHaveProperty(no);
  });

  it("offers a save of a change only once something differs", async () => {
    const form = await open("red-hat");
    const dirty = () => one(form.out, "SaveRow").props.dirty;
    expect(dirty()).toBe(false);
    field(form.out, "Players can buy it").onChange(false);
    await settle();
    expect(dirty()).toBe(true);
    field(form.out, "Players can buy it").onChange(true);
    await settle();
    expect(dirty()).toBe(false);
  });

  it("says who can buy while only the server may, and what paying with levels does", async () => {
    expect(words((await open("red-hat")).out)).toContain("only your server can buy it");
    expect(words((await open("red-hat")).out)).not.toContain("This currency has levels");
    said["/items"] = listed([HAT], { from: "signed_in", show: false });
    said["/setup"] = { ...SETUP, currencies: [{ ...SETUP.currencies[0], levels: { first: 100, growth: 10 } }], items: [HAT] };
    const { EditItem } = await page("items");
    said["/a1/setup"] = said["/setup"];
    const view = show(() => EditItem());
    await settle();
    const form = words(inside(one(loaded(view.out), "Form")).out);
    expect(form).not.toContain("only your server can buy it");
    expect(form).toContain("This currency has levels");
  });

  it("has a tick that means on, for what a save calls off", async () => {
    said["/items"] = listed([{ ...HAT, off: true }]);
    const form = await open("red-hat");
    const on = () => one(form.out, "Check", (props: any) => props.label === "On").props;
    expect(on().checked).toBe(false);
    on().onChange(true);
    await settle();
    expect((await save(form)).items[0].off).toBe(false);
  });

  it("asks for a currency before a price", async () => {
    said["/setup"] = { currencies: [], goals: [] };
    params = { key: "potion" };
    const { EditItem } = await page("items");
    said["/a1/setup"] = said["/setup"];
    const view = show(() => EditItem());
    await settle();
    const form = inside(one(loaded(view.out), "Form"));
    field(form.out, "Players can buy it").onChange(true);
    await settle();
    expect(words(form.out)).toContain("This app has no currency yet.");
    expect(one(form.out, "SaveRow").props.disabled).toBe(true);
  });
});

describe("a player's items", () => {
  const OWNED = { items: [{ item: "potion", title: "Potion", icon: null, amount: 4, worn: false, ends_at: null }] };
  const open = async () => {
    const { ItemsOf } = await page("items");
    const view = show(() => ItemsOf({ player: "u1" }));
    await settle();
    return view;
  };

  it("ask for nothing about the player while the app has none", async () => {
    said["/items"] = listed([]);
    expect((await open()).out).toBeNull();
    expect(posts()).toEqual([]);
  });

  it("give and take with an Undo, never more than the player has, and with a new key for each change", async () => {
    said["/players/items"] = OWNED;
    said["/players/items/change"] = { duplicate: false, item: "potion", amount: 2, changed: -2 };
    const owned = inside((await open()).out);
    await settle();
    expect(calls.some(({ url }) => url.includes("u1"))).toBe(false); // The id stays out of the address.
    const give = inside(one(loaded(owned.out), "GiveItem"));
    field(give.out, "Which way").onChange("take");
    await settle();
    field(give.out, "Item").onChange("potion");
    field(give.out, "How many").onChange("5");
    await settle();
    const button = () => one(give.out, "Button").props;
    expect(button().disabled).toBe(true);
    field(give.out, "How many").onChange("2");
    await settle();
    expect(button().disabled).toBe(false);
    one(give.out, "form").props.onSubmit({ preventDefault: () => {} });
    await settle();
    const changes = () => posts().filter(({ url }) => url.endsWith("/change")).map(({ body }) => body);
    expect(changes()[0]).toMatchObject({ player: "u1", item: "potion", amount: -2, reason: "support" });
    const [text, action] = tell.mock.calls[0]!;
    expect(text).toBe("Took 2 Potion. The player has 2 now.");
    action!.run();
    await settle();
    expect(changes()[1]).toMatchObject({ item: "potion", amount: 2, reason: "undo" });
    expect(changes()[1].key).not.toBe(changes()[0].key);
  });

  it("offer no Undo for an item that is off, and say so before it is taken", async () => {
    said["/items"] = listed([{ ...POTION, off: true }]);
    said["/players/items"] = OWNED;
    said["/players/items/change"] = { duplicate: false, item: "potion", amount: 2, changed: -2 };
    const owned = inside((await open()).out);
    await settle();
    const give = inside(one(loaded(owned.out), "GiveItem"));
    field(give.out, "Which way").onChange("take");
    await settle();
    field(give.out, "Item").onChange("potion");
    await settle();
    expect(words(give.out)).toContain("can't give it back until you turn it on");
    one(give.out, "form").props.onSubmit({ preventDefault: () => {} });
    await settle();
    expect(tell.mock.calls).toEqual([["Took 2 Potion. The player has 2 now.", undefined]]);
  });

  it("try a failed page of the history again as it was, and keep the lines before it", async () => {
    said["/players/items"] = OWNED;
    said["/players/items/log"] = { log: [{ item: "potion", amount: 1, why: "call:gift", at: "2026-12-20T10:00:00.000Z" }], next: 7 };
    const owned = inside((await open()).out);
    await settle();
    const history = inside(one(loaded(owned.out), "ItemHistory"));
    one(history.out, "details").props.onToggle({ currentTarget: { open: true } });
    await settle();
    said["/players/items/log"] = Response.json({ error: "offline", message: "No connection." }, { status: 503 });
    one(history.out, "Button", (props) => words(props.children) === "Show more").props.onClick();
    await settle();
    said["/players/items/log"] = { log: [{ item: "potion", amount: 2, why: "use", at: "2026-12-19T10:00:00.000Z" }], next: null };
    one(history.out, "Trouble").props.retry();
    await settle();
    expect(posts().filter(({ url }) => url.endsWith("/log")).map(({ body }) => body.from)).toEqual([undefined, 7, 7]);
    expect(all(history.out, ({ type }) => type === "li")).toHaveLength(2);
  });

  it("only show to a viewer", async () => {
    said["/players/items"] = OWNED;
    app.may = { boards: false, manage: false, clear: false };
    const owned = inside((await open()).out);
    await settle();
    expect(words(loaded(owned.out))).toContain("Potion");
    expect(has(loaded(owned.out), "GiveItem")).toBe(false);
  });
});

describe("the gift codes of one player", () => {
  const open = async () => {
    const { CodesOf } = await page("gift-codes");
    const view = show(() => CodesOf({ player: "u1" }));
    await settle();
    return view.out;
  };
  it("show with their batch, also in an app without items, and not at all when there are none", async () => {
    said["/items"] = listed([]);
    said["/players/gift-codes"] = { codes: [] };
    expect(await open()).toBeNull();
    said["/players/gift-codes"] = { codes: [{ batch: "news", title: "Newsletter", used_at: "2026-12-20T10:00:00.000Z" }] };
    const part = await open();
    expect(words(part)).toContain("Newsletter");
    expect(one(part, "When").props.time).toBe("2026-12-20T10:00:00.000Z");
    expect(posts().map(({ url, body }) => [url, body])).toEqual(Array(2).fill(["/api/apps/a1/players/gift-codes", { player: "u1" }])); // The id stays out of the address.
  });
});

describe("the gift codes", () => {
  const open = async () => {
    const { GiftCodesPage } = await page("gift-codes");
    const view = show(() => GiftCodesPage());
    await settle();
    return view;
  };

  it("start with one button, and with a reason for a viewer", async () => {
    expect(one(loaded((await open()).out), "Go").props.to).toBe("+new");
    app.may = { boards: false, manage: false, clear: false };
    const again = vi.spyOn(globalThis, "setInterval");
    const viewer = loaded((await open()).out);
    expect(again).not.toHaveBeenCalled(); // Each read takes every unused code.
    again.mockRestore();
    expect(has(viewer, "Go")).toBe(false);
    expect(words(viewer)).toContain("can make gift codes");
  });

  it("tell a member why a batch without codes can't be used", async () => {
    said["/gift-codes"] = { batches: [batch()] };
    const line = async () => words(inside(one(loaded((await open()).out), "Batch")).out);
    expect(await line()).not.toContain("Nobody can use it yet.");
    app.may.manage = false;
    expect(await line()).toContain("Nobody can use it yet.");
  });

  it("show new codes once, until the person has them", async () => {
    said["/gift-codes"] = { batches: [batch()] };
    said["/gift-codes/news/codes"] = { codes: ["AAAA-BBBB", "CCCC-DDDD"] };
    const view = await open();
    const make = () => one(loaded(view.out), "Button", (props) => props["aria-label"] === "Make codes for Newsletter").props;
    make().onClick();
    await settle();
    field(view.out, "How many").onChange("1001");
    await settle();
    expect(one(view.out, "Ask").props.disabled).toBe(true);
    field(view.out, "How many").onChange("2");
    await settle();
    one(view.out, "Ask").props.onYes();
    await settle();
    expect(posts()[0]!.body).toEqual({ count: 2, key: expect.any(String) });
    expect(words(one(view.out, "Fresh").props.children)).toContain("AAAA-BBBB\nCCCC-DDDD");
    expect(make().disabled).toBe(true); // Other codes would take the place of these.
    one(view.out, "Fresh").props.onDone();
    await settle();
    expect(has(view.out, "Fresh")).toBe(false);
  });

  it("ask before a batch is deleted, and only offer it to who may", async () => {
    said["/gift-codes"] = { batches: [batch()] };
    said["/gift-codes/news"] = { deleted: true };
    const view = await open();
    one(loaded(view.out), "Button", (props) => props["aria-label"] === "Delete Newsletter").props.onClick();
    await settle();
    expect(posts()).toEqual([]);
    expect(words(one(view.out, "Ask").props.children)).toContain("You cannot undo it.");
    one(view.out, "Ask").props.onYes();
    await settle();
    expect(posts()[0]).toMatchObject({ method: "DELETE", url: expect.stringContaining("/gift-codes/news") });
    app.may = { boards: true, manage: false, clear: false };
    const member = loaded((await open()).out);
    expect(all(member, ({ type }) => type?.name === "Button")).toEqual([]);
    expect(has(member, "Go")).toBe(true);
  });

  const form = async (key?: string) => {
    params = key ? { batch: key } : {};
    const { EditGiftCodes } = await page("gift-codes");
    const view = show(() => EditGiftCodes());
    await settle();
    return inside(one(loaded(view.out), "Form"));
  };
  const submit = async (view: any) => {
    one(view.out, "form").props.onSubmit({ preventDefault: () => {} });
    await settle();
    return posts()[0]?.body;
  };

  it("change only the title, the limit and the end once somebody used one, and send the rest as it was", async () => {
    const ends = new Date(Math.floor(Date.now() / 86_400_000 + 9) * 86_400_000).toISOString();
    said["/gift-codes"] = { batches: [batch({ ends, key: "launch", shared: true, most: 1000, used: 4, from: "signed_in", starts: "2026-01-01T00:00:00.000Z" })] };
    said["/gift-codes/launch"] = { result: "changed" };
    const view = await form("launch");
    expect(has(view.out, "Gifts")).toBe(false);
    expect(all(view.out, ({ props }) => props.label === "Code")).toEqual([]);
    field(view.out, "How many players can use it").onChange("50");
    await settle();
    expect(await submit(view)).toEqual({ title: "Newsletter", gives: [{ currency: "coins", amount: 100 }], most: 50, from: "signed_in", starts: "2026-01-01T00:00:00.000Z", ends });
  });

  it("keep the code of a batch when the field stays empty, and warn of a short one", async () => {
    said["/gift-codes"] = { batches: [batch({ key: "launch", shared: true, most: 1000, ends: new Date(Date.now() + 86_400_000).toISOString() })] };
    said["/gift-codes/launch"] = { result: "changed" };
    const view = await form("launch");
    field(view.out, "Code").onChange("ab-12 cd");
    await settle();
    expect(words(view.out)).toContain("Short codes are guessed.");
    field(view.out, "Code").onChange("");
    await settle();
    expect(await submit(view)).not.toHaveProperty("code");
  });

  it("stop a batch with an end in the past, also before its start", async () => {
    const starts = new Date(Math.floor(Date.now() / 86_400_000 + 5) * 86_400_000).toISOString();
    said["/gift-codes"] = { batches: [batch({ key: "launch", starts, ends: new Date(Date.parse(starts) + 86_400_000).toISOString() })] };
    said["/gift-codes/launch"] = { result: "changed" };
    const view = await form("launch");
    field(view.out, "Ends").onChange("2026-01-01 00:00");
    await settle();
    expect(words(view.out)).not.toContain("It must end after it starts.");
    expect(await submit(view)).toMatchObject({ starts, ends: "2026-01-01T00:00:00.000Z" });
  });

  it("offer a member only what a server sends", async () => {
    app.may.manage = false;
    const options = field((await form()).out, "Who can use a code in the game").options;
    expect(options.filter(({ disabled }: { disabled?: boolean }) => !disabled).map(({ value }: { value: string }) => value)).toEqual(["server"]);
  });
});
