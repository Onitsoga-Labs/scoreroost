import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OURS, type OwnWords, type WordingPart, ownWords, wordingState } from "../worker/clef-words";
import { TRY_LENGTH } from "../worker/numbers";
import { checkConfig, uploadWording, wordingTry } from "../worker/schemas";
import { type Element, all, mount, one, settle, words } from "./hooks";

/* The form for the wording of the AI checks, and the try beside it, pressed without a browser. */

let app: any;
const tell = vi.fn();
vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hooks")).hooks }));
vi.mock("react-router", async (original) => ({ ...(await original<object>()), useLocation: () => ({ hash: "", key: "one", pathname: "/app/a1", search: "" }) }));
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }), Words: () => null }));
vi.mock("../src/shell", () => ({ useApps: () => ({}), useStudio: () => ({}), useMe: () => ({}) }));
vi.mock("../src/ui", async (original) => ({ ...(await original<object>()), useTell: () => tell }));

const FILES = import.meta.glob<Record<string, any>>("../src/{checks,wording}.tsx");
const file = (name: string) => FILES[`../src/${name}`]!();

type Call = { url: string; body: any };
let calls: Call[];
let answer: (call: Call) => unknown;
const views: { end: () => void }[] = [];
const show = (run: () => unknown) => {
  const view = mount<any>(run);
  views.push(view);
  return view;
};
const inside = (element: Element) => show(() => element.type(element.props));
beforeEach(() => {
  app = { id: "a1", name: "Nest", status: "live", for_children: false, workspace: { id: "w", name: "Night Owl" }, may: { manage: true } };
  calls = [];
  answer = () => ({ saved: true });
  tell.mockClear();
  vi.stubGlobal("fetch", async (url: string, init: { method: string; body?: string }) => {
    if (init.method === "GET") return Response.json({ on: true, ready: true, running: false, waiting: 0, left: 0 });
    const call = { url, body: JSON.parse(init.body!) };
    calls.push(call);
    const said = await answer(call);
    return said instanceof Response ? said : Response.json(said);
  });
});
afterEach(() => {
  for (const view of views.splice(0)) view.end();
  vi.unstubAllGlobals();
});

const setupWith = (own: OwnWords = {}, country = false, on = true) => ({
  names: {},
  feedback: true,
  checks: { names: on, feedback: on, calls: on, country, unseen: false },
  check_config: Object.fromEntries((["names", "messages", "texts", "pictures"] as const).map((part) => [part, wordingState(part, own[part], country)])),
});
const page = async (setup: object) => {
  const { AiChecks } = await file("checks.tsx");
  const view = show(() => AiChecks({ setup, reload: async () => {} }));
  await settle();
  return view;
};
/** One part, opened. */
const part = async (view: { out: unknown }, name: string) => {
  const form = inside(one(view.out, "WordingOf", (props) => props.part === name));
  one(form.out, "details").props.onToggle({ currentTarget: { open: true } });
  await settle();
  return {
    form,
    labels: () => all(form.out, ({ type }) => type?.name === "Field").map(({ props }) => props.label as string),
    type: async (label: string, text: string) => (one(form.out, "Field", (props) => props.label.startsWith(label)).props.onChange(text), await settle()),
    save: async () => (one(form.out, "form").props.onSubmit({ preventDefault() {} }), await settle()),
    button: (text: string) => all(form.out, ({ type, props }) => type?.name === "Button" && words(props.children) === text)[0],
  };
};

describe("what the form says about a wording", () => {
  it("is what the server says", async () => {
    const { ownOf, wrongWording } = await file("wording.tsx");
    const draftOf = (words: object) => Object.fromEntries(Object.entries(words).map(([field, value]) => [field, typeof value === "number" ? String(Math.round(value * 100)) : value]));
    const schema = (name: WordingPart, own: object | null) => (name === "uploads" ? uploadWording.nullable().safeParse(own) : checkConfig.safeParse({ [name]: own })).success;
    for (const name of ["names", "messages", "texts", "pictures", "uploads"] as const) {
      const ours = OURS[name];
      expect(ownOf(draftOf(ours), ours), name).toBeNull();
      const number = "mark_from" in ours ? "mark_from" : "refuse_from";
      const tries: [string, string][] = [["question", ""], ["question", "é".repeat(300)], ["question", "😀".repeat(300)], ["question", "a".repeat(301)], ["ok", " "], ["ok", "a".repeat(200)], ["ok", ` ${"a".repeat(200)} `], ["ok", "a".repeat(201)], ...Array.from({ length: 103 }, (_, n): [string, string] => [number, String(n)]), [number, "80.5"]];
      for (const [field, text] of tries) {
        const draft = { ...draftOf(ours), [field]: text };
        const fits = !Object.values(wrongWording(draft, ours)).some(Boolean);
        // An empty field and "80.5" never leave the page.
        expect(fits, `${name} ${field} ${text.slice(0, 9)}`).toBe(!!text.trim() && !text.includes(".") && schema(name, ownOf(draft, ours)));
        if (fits) expect(ownOf(draft, ours)).toEqual(ownWords(name, ownOf(draft, ours)));
      }
    }
  });

  it("has the room of the try", () => {
    for (const [name, most] of Object.entries(TRY_LENGTH)) {
      expect(wordingTry.safeParse({ part: name, text: "a".repeat(most) }).success, name).toBe(true);
      expect(wordingTry.safeParse({ part: name, text: "a".repeat(most + 1) }).success, name).toBe(false);
    }
  });
});

describe("the form", () => {
  it("sends only what is not ours, and nothing while nothing changed", async () => {
    const names = await part(await page(setupWith()), "names");
    await names.save();
    expect(calls).toEqual([]);
    await names.type("Counts as hate", " Slurs\nonly ");
    await names.type("Refuse from", "95");
    await names.save();
    expect(calls).toEqual([{ url: "/api/apps/a1/setup", body: { check_config: { names: { hate: "Slurs only", refuse_from: 0.95 } }, check: false } }]);
    calls = [];
    await names.type("Refuse from", "40"); // Below "Show it to me from".
    await names.save();
    expect(calls).toEqual([]);
  });

  it("keeps the question about the country while its field is hidden", async () => {
    const own = { names: { question_there: "Is it rude there?" } };
    const names = await part(await page(setupWith(own)), "names");
    expect(names.labels().some((label) => label.includes("country"))).toBe(false);
    await names.type("Counts as hate", "Slurs");
    await names.save();
    expect(calls[0]!.body.check_config).toEqual({ names: { question_there: "Is it rude there?", hate: "Slurs" } });
    const with_it = await part(await page(setupWith(own, true)), "names");
    expect(with_it.labels()).toContain("What it's asked about the player's country");
  });

  it("asks once before it goes back to ours, and then sends null", async () => {
    const names = await part(await page(setupWith({ names: { hate: "Slurs" } })), "names");
    names.button("Go back to our wording")!.props.onClick();
    await settle();
    expect(calls).toEqual([]);
    one(names.form.out, "Ask").props.onYes();
    await settle();
    expect(calls.map(({ body }) => body)).toEqual([{ check_config: { names: null }, check: false }]);
    expect((await part(await page(setupWith()), "names")).button("Go back to our wording")).toBeUndefined();
  });

  it("only shows the words to somebody without the right", async () => {
    app.may = { manage: false };
    const view = await page(setupWith({ names: { hate: "Slurs" } }));
    for (const { props } of all(view.out, ({ type }) => type?.name === "Turn")) expect(props.disabled).toBe(true);
    const names = await part(view, "names");
    expect(names.labels()).toEqual([]);
    expect(names.button("Save the wording")).toBeUndefined();
    expect(words(one(names.form.out, "dl"))).toContain("Slurs");
  });

  it("says that it catches most names that are bad everywhere only for our own wording", async () => {
    const about = async (setup: object) => one((await page(setup)).out, "Turn", ({ id }) => id === "checks-names").props.about as string;
    expect(await about(setupWith())).toContain("It catches most names that are bad everywhere");
    expect(await about(setupWith({ names: { question_there: "x" } }))).toContain("It catches most names that are bad everywhere"); // Nobody is asked it now.
    for (const setup of [setupWith({ names: { refuse_from: 1 } }), setupWith({}, true), setupWith({ names: { question_there: "x" } }, true)]) expect(await about(setup)).not.toContain("catches most names");
  });

  it("turns the country on only with the check of names", async () => {
    const turn = async (on: boolean) => one((await page(setupWith({}, false, on))).out, "Turn", ({ id }) => id === "checks-country").props;
    expect((await turn(false)).disabled).toBe(true);
    const props = await turn(true);
    expect(props.disabled).toBe(false);
    props.onChange(true);
    await settle();
    expect(calls.map(({ body }) => body)).toEqual([{ checks: { country: true }, check: false }]);
  });
});

describe("the switch for names that nobody checked", () => {
  const unseen = async (on: boolean, names = true) => {
    const setup = setupWith({}, false, names);
    const view = await page({ ...setup, checks: { ...setup.checks, unseen: on } });
    return { view, props: one(view.out, "Turn", ({ id }) => id === "checks-unseen").props };
  };
  it("asks before it goes on, and not before it goes off", async () => {
    const off = await unseen(false);
    off.props.onChange(true);
    await settle();
    expect(calls).toEqual([]);
    const ask = one(off.view.out, "Ask").props;
    expect(ask.title).toBe("Show names that no model has looked at?");
    ask.onYes();
    await settle();
    expect(calls.map(({ body }) => body)).toEqual([{ checks: { unseen: true }, check: false }]);
    calls = [];
    (await unseen(true)).props.onChange(false);
    await settle();
    expect(calls.map(({ body }) => body)).toEqual([{ checks: { unseen: false }, check: false }]);
  });

  it("needs the check of names, and no model", async () => {
    expect((await unseen(false, false)).props.disabled).toBe(true);
    vi.stubGlobal("fetch", async () => Response.json({ on: true, ready: false, running: false, waiting: 3, left: 0 }));
    const { view } = await unseen(false);
    await settle();
    const closed = (id: string) => one(view.out, "Turn", (props: any) => props.id === id).props.disabled;
    expect([closed("checks-unseen"), closed("checks-country")]).toEqual([false, true]);
  });
});

describe("a try", () => {
  const start = async () => {
    const names = await part(await page(setupWith()), "names");
    await names.type("Counts as hate", "Slurs");
    const element = () => one(names.form.out, "Try");
    const view = show(() => element().type(element().props));
    const go = async () => (one(view.out, "form").props.onSubmit({ preventDefault() {} }), await settle());
    const type = async (name: string, text: string) => (one(view.out, name).props.onChange(text), await settle());
    return { names, view, go, type };
  };

  it("sends the wording on the page with a country, and drops the result when something changes", async () => {
    answer = () => ({ yours: { result: "unsure", kind: "sexual", at_home: true }, ours: { result: "refuse", kind: "sexual" } });
    const { view, go, type, names } = await start();
    await type("Field", " Kuntz ");
    await type("Suggest", "germany");
    await go();
    expect(calls).toEqual([{ url: "/api/apps/a1/checks/try", body: { part: "names", words: { hate: "Slurs" }, text: "Kuntz", country: "DE" } }]);
    expect(words(view.out)).toContain("ordinary word where the player lives");
    await names.type("Counts as hate", "Slurs and more");
    view.draw();
    expect(words(view.out)).not.toContain("ordinary word");
  });

  it("lists the countries by their names, which the list shows", async () => {
    const { form } = await part(await page(setupWith({}, true)), "names");
    const names = one(inside(one(form.out, "Try")).out, "Suggest").props.choices.map(({ about }: { about: string }) => about);
    expect(names.slice(0, 4)).toEqual(["Afghanistan", "Åland Islands", "Albania", "Algeria"]);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
  });
  it("asks nothing with a country that does not exist", async () => {
    const { go, type } = await start();
    await type("Field", "Kuntz");
    await type("Suggest", "XX");
    await go();
    expect(calls).toEqual([]);
  });

  it("says when it goes on after the day's amount is used up", async () => {
    answer = () => Response.json({ error: "checks_used_up", message: "x", retry_after: 20_000 }, { status: 429 });
    const { view, go, type } = await start();
    await type("Field", "Kuntz");
    await go();
    expect(words(view.out)).toContain("Try again in 6 hours. What you typed stays here.");
    expect(one(view.out, "Field").props.value).toBe("Kuntz");
  });
});
