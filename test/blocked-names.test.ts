import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Element, all, mount, one, settle, words } from "./hooks";
import list from "./name-test.json";
import { appObject } from "../worker/app-object";
import { isDoubted, nameSettings, readName } from "../worker/app-object/player";
import { readSetup, saveSetup } from "../worker/app-object/setup";
import type { Store } from "../worker/app-object/store";
import { saveTeam } from "../worker/app-object/team";
import { BLOCKED, DEFAULTS_COUNT, checkName } from "../worker/player-name";
import { setup as setupSchema } from "../worker/schemas";
import { room } from "./room";

/* The list of blocked names: our defaults, what the developer takes out and adds, and the part of the settings that shows it. */

const DEFAULTS = BLOCKED.flatMap((group) => group.words);
const LONG = { longest: 60 };
const isRefused = (name: string, unblock: string[] = []) => "why" in checkName(name, { ...LONG, unblock });
/** Never the last letter: a digit there counts as decoration. */
const digits = (word: string) => word.replace(/i(?=.)/, "1").replace(/e(?=.)/, "3");
/** Another default that is left when the 1 is left out. */
const NEAR: Record<string, string> = { mierda: "merda", spasti: "spast" };
/** A word as people hide it: in capitals, with breaks, with digits around it and with digits as letters. */
const hidden = (word: string) => [word.toUpperCase(), word[0]!.toUpperCase() + word.slice(1), [...word].join("_"), `${word}99`, digits(word), `${digits(word)}99`];

describe("the defaults", () => {
  it("are many, in groups, each once and as a plain word", () => {
    expect(DEFAULTS_COUNT).toBeGreaterThan(600);
    expect(new Set(DEFAULTS).size).toBe(DEFAULTS.length);
    for (const { title, words } of BLOCKED) expect([title, words.length > 20]).toEqual([title, true]);
    for (const word of DEFAULTS) expect(word).toMatch(/^[a-z]{3,40}$/);
  });

  it("are each refused, and pass in every spelling after they were taken out", () => {
    const wrong: string[] = [];
    for (const word of DEFAULTS)
      for (const name of [word, ...hidden(word)]) {
        if (!isRefused(name)) wrong.push(`${name} passes`);
        if (isRefused(name, [word, NEAR[word] ?? word])) wrong.push(`${name} is refused without ${word}`);
      }
    expect(wrong).toEqual([]);
  });

  it("still count when another one was taken out", () => {
    const out = ["shit", "support", "bitch"];
    for (const name of ["shit", "sh1t99", "S_h_i_t", "SupportMain", "Support", "Bitche57"]) expect([name, isRefused(name), isRefused(name, out)]).toEqual([name, true, false]);
    for (const name of ["bullshit", "Shithead", "fuck", "AdminBob", "Penistone", "Shit_Fuck", "bitch_cunt"]) expect([name, isRefused(name, out)]).toEqual([name, true]);
    // An honest word covers for nothing, and a word that was taken out does not make it worse.
    expect(checkName("Blue_Tit_Shit")).toEqual({ why: "word" });
    expect(checkName("Blue_Tit_Shit", { unblock: ["shit"] })).toEqual({ why: "word", again: true });
    expect(checkName("Tit_Shit", { unblock: ["shit", "tit"] })).toEqual({ name: "Tit_Shit" });
  });

  it("can all be taken out, and the codes of hate groups stay", () => {
    for (const word of DEFAULTS) expect(isRefused(word, DEFAULTS), word).toBe(false);
    for (const { name } of list) if (isRefused(name) && "why" in checkName(name, LONG) && (checkName(name, LONG) as { why: string }).why === "word") expect([name, isRefused(name, DEFAULTS)]).toEqual([name, /1488|8814/.test(name)]);
    for (const name of ["Fox1488", "Max_14_88", "x8814"]) expect(isRefused(name, DEFAULTS), name).toBe(true);
  });

  it("hold for each set apart, however many sets there are", () => {
    for (let round = 0; round < 2; round++) for (const word of DEFAULTS.slice(0, 20)) expect([isRefused(word, [word]), isRefused("fuck", [word])]).toEqual([false, true]);
    expect(isRefused("shit", ["fuck", "shit"])).toBe(isRefused("shit", ["shit", "fuck"]));
  });

  it("let words of the system pass inside a longer name", () => {
    for (const name of ["Server", "system7", "R_o_o_t", "NULL", "Everyone"]) expect(isRefused(name), name).toBe(true);
    for (const name of ["SolarSystem", "Joe_Root", "NullPointer", "ServerFox", "HomeOwner", "SquareRoot"]) expect(isRefused(name), name).toBe(false);
  });

  it("stop nobody with an honest name in the languages of the list", () => {
    const honest = {
      Italian: ["Francesca", "Giuseppe", "Cazzaniga", "Alessandro", "Merlo", "Scopelliti", "Stronati", "Fichera", "Pompilio", "Assunta", "Finocchiaro", "Culotta", "Stefan_Culotta", "Pier_Dolce"],
      Portuguese: ["Conceição", "João", "Fodé", "Foda", "Carvalho", "Porra", "Caramelo", "Merdan", "Vadia", "Cunha", "Coutinho", "Putini", "Rodolfo_da_Serra", "Oscar_Alho"],
      Dutch: ["Dikkers", "Hoekstra", "Klootwijk", "Kutsch", "Neukirch", "Kankaanpää", "Beerend", "Sjoerd", "Teringa", "Hoerner"],
      Polish: ["Kurwa", "Pierzyna", "Zbigniew", "Małgorzata", "Jebali", "Chujko", "Sukiennik", "Dupont", "Szczepan", "Pizarro"],
      Turkish: ["Kurucu", "Siktaş", "Yarkın", "Orospina", "İbrahim", "Ibn_Sina", "Serefettin", "Göksu", "Kutluay", "Piçarra", "Işık_Tiryaki"],
      Spanish: ["Buceta", "Concha", "Pollard", "Negredo", "Violeta", "Culebra", "Marica", "Carlo_Licon", "Pablo_Licona", "Aspen_Dejardin"],
      French: ["Vlado", "Encausse", "Salomé", "Merden", "Couillard", "Gaspar_Touzé", "Cara_Lhote"],
      German: ["Wichmann", "Fickert", "Hurlimann", "Schwanz", "Arschavin", "Horny", "Wolfgang_Bangert", "Spielleiter_Max"],
      Others: ["Youpin", "Jorga_Smith", "Vegas_Chambers", "Grace_Ward", "NeoNazir", "Skill_Blacksmith", "Glass_Hat", "Phuc_Khanh", "Great_Shitake", "GameMaster"],
      // First and family names that meet in a word of the list, and words that are honest in a longer name.
      Met: ["Harshit_Bagga", "harshitbagga", "Harshit_Brain", "Rishit_Staines", "Ibne_Safi", "Manal_Sexton", "Shota_Conway", "Supaporn_Stark", "Teodoro_Spurlock", "Bukka_Keshav", "Counter_Terrorist", "Sperm_Whale", "Dildora"],
    };
    for (const [language, names] of Object.entries(honest)) for (const name of names) expect([language, name, isRefused(name)]).toEqual([language, name, false]);
  });

  it("refuse what the list before refused, and keep the name Dildora to one word", () => {
    for (const name of ["Whore", "wh0re69", "AttentionWhore", "pédé", "Sale_pede", "Dildo_Ranger", "DildoRanger", "Orospu_Çocuğu"]) expect(isRefused(name), name).toBe(true);
    for (const word of ["rape", "raghead", "racewar"]) expect(isRefused(`Dildo_${word}`, [word]), word).toBe(true);
  });
});

describe("what the developer took out", () => {
  const inside = <T>(name: string, run: (store: Store) => T) => runInDurableObject(appObject(env, { id: `blocked ${name}`, jurisdiction: "eu" }), (app) => run(app.store));
  const save = (store: Store, sent: unknown) => saveSetup(store, setupSchema.parse(sent), Date.now());

  it("holds for players, teams and the second look, and comes back with an empty list", () =>
    inside("out", (store) => {
      save(store, { names: true, teams: { size: 5 } });
      expect(readName(store, "p", "Sh1t99")).toEqual({ reason: "bad_name", why: "word" });
      expect(saveTeam(store, "t", "Shit Foxes", room(1e9), Date.now())).toMatchObject({ refused: "bad_name" });
      const saved = save(store, { names: { unblock: ["shit", "staff"] } });
      expect(saved).toMatchObject({ names: { result: "changed", reads: expect.stringContaining("2 words of the default blocked names are taken out") } });
      expect(readSetup(store).names).toMatchObject({ unblock: ["shit", "staff"], refuse: [] });
      expect(readName(store, "p", "Sh1t99")).toEqual({ name: "Sh1t99" });
      expect([isDoubted(store, "Sh1t99"), isDoubted(store, "Staff_Fox"), isDoubted(store, "Great_Tit")]).toEqual([false, false, true]);
      expect(saveTeam(store, "t", "Shit Foxes", room(1e9), Date.now())).not.toHaveProperty("refused");
      save(store, { names: { longest: 12 } }); // What is left out stays.
      expect(readName(store, "p", "Shit")).toEqual({ name: "Shit" });
      save(store, { names: { unblock: [] } });
      expect(readName(store, "q", "Shit")).toEqual({ reason: "bad_name", why: "word" });
    }));

  it("is empty for a setting that was stored without it", () =>
    inside("stored", (store) => {
      save(store, { names: true });
      store.change(Date.now(), () => store.all("UPDATE meta SET names_json = ?", JSON.stringify({ longest: 12, allow: ["Penistone"] })));
      expect(nameSettings(store)).toMatchObject({ longest: 12, unblock: [], refuse: [] });
      expect(readName(store, "p", "Shit")).toEqual({ reason: "bad_name", why: "word" });
      expect(readName(store, "p", "Penistone")).toEqual({ name: "Penistone" });
    }));

  it("takes only a word of the list, and says so", () => {
    const said = setupSchema.safeParse({ names: { unblock: ["shit", "night"] } });
    expect(said.error?.issues.map(({ path, message }) => [path.join("."), message])).toEqual([["names.unblock.1", "This word is not one of the default blocked words, so there is nothing to take out."]]);
    expect(setupSchema.parse({ names: { unblock: [" SHIT "] } }).names).toEqual({ unblock: ["shit"] });
  });
});

vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hooks")).hooks }));
vi.mock("react-router", async (original) => ({ ...(await original<object>()), useNavigate: () => () => {}, useLocation: () => ({ hash: "", key: "one", pathname: "/app/a1", search: "" }) }));
vi.mock("../src/shell", () => ({ useMe: () => ({}), useStudio: () => ({}), useApps: () => ({}) }));
const may = vi.hoisted(() => ({ manage: true, clear: true, own: true }));
vi.mock("../src/app", () => ({ useApp: () => ({ app: { id: "a1", status: "live", may, workspace: { id: "w1", name: "Nest" } }, at: "/api/apps/a1", reload: async () => {} }) }));
const FILES = import.meta.glob<Record<string, any>>("../src/{blocked-names,player-settings,settings}.tsx");

describe("the page", () => {
  const views: { end: () => void }[] = [];
  const show = <T>(run: () => T) => {
    const view = mount(run);
    views.push(view);
    return view;
  };
  beforeEach(() => void vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} }));
  afterEach(() => {
    for (const view of views.splice(0)) view.end();
    vi.unstubAllGlobals();
  });
  const lines = (tree: unknown) => all(tree, ({ type }) => type?.name === "Word").map(({ props }) => `${props.word}${props.own ? " (own)" : ""}${props.out ? " (out)" : ""}`);
  const word = (tree: unknown, name: string) => all(tree, ({ type, props }) => type?.name === "Word" && props.word === name)[0]!;
  const press = (tree: unknown, name: string) => word(tree, name).props.onPress({ parentElement: null });
  const button = (tree: unknown, label: string) => one(tree, "Button", (props) => words(props.children).startsWith(label)).props;

  async function page(first: { own?: string[]; out?: string[] } = {}, reads = false) {
    const { BlockedNames } = await FILES["../src/blocked-names.tsx"]!();
    let now = { own: first.own ?? [], out: first.out ?? [] };
    const view = show<any>(() => BlockedNames({ ...now, onChange: reads ? undefined : (next: typeof now) => (now = next) }));
    const type = async (text: string) => (one(view.out, "Field").props.onChange(text), await settle());
    return { view, type, now: () => now, draw: () => view.draw() };
  }

  it("takes a default out, keeps it in sight, and puts it back", async () => {
    const { view, now, draw } = await page();
    expect(words(view.out)).toContain(`${DEFAULTS_COUNT} blocked: all ${DEFAULTS_COUNT} defaults`);
    expect(all(view.out, ({ type }) => type === "details")).toHaveLength(BLOCKED.length);
    expect(all(view.out, ({ type, props }) => type === "details" && props.open)).toEqual([]);
    press(view.out, "shit"), draw();
    expect(now()).toEqual({ own: [], out: ["shit"] });
    expect(words(view.out)).toContain(`${DEFAULTS_COUNT - 1} blocked: ${DEFAULTS_COUNT - 1} of our ${DEFAULTS_COUNT} defaults`);
    expect(lines(view.out)).toContain("shit (out)");
    press(view.out, "shit"), draw();
    expect(now()).toEqual({ own: [], out: [] });
  });

  it("puts all defaults back, and keeps the own words", async () => {
    const { view, now, draw } = await page({ own: ["nox"], out: ["shit", "staff"] });
    const focus = vi.fn();
    button(view.out, "Put all defaults back").onClick({ currentTarget: { parentElement: { isConnected: true, parentElement: null, querySelector: () => ({ focus }) } } });
    draw();
    expect(now()).toEqual({ own: ["nox"], out: [] });
    expect(() => button(view.out, "Put all defaults back")).toThrow();
    expect(focus).toHaveBeenCalledOnce(); // The button is gone, so the keyboard goes to the search.
  });

  it("puts a typed default back, and takes one as an own word where that blocks more", async () => {
    const { view, type, now, draw } = await page({ out: ["admin", "shit"] });
    await type("foo, Adm1n");
    button(view.out, "Add 2 words").onClick();
    await settle(), draw();
    expect(now()).toEqual({ own: ["foo"], out: ["shit"] });
    // "server" is refused only as the whole name, and "admin" only as a whole word.
    for (const [typed, saved] of [["s3rver", "server"], ["Admin", "admin"]] as const) {
      await type(typed);
      expect(words(view.out)).toContain(`In names that players choose, an own word counts anywhere, so adding “${saved}” blocks more than our default does.`);
      button(view.out, "Add the word").onClick();
      await settle(), draw();
      expect(now().own.at(-1)).toBe(saved);
    }
    // These count no more as own words: one counts anywhere already, one is too short, and one is there.
    for (const typed of ["fuck", "kys", "server"]) {
      await type(typed);
      expect([typed, button(view.out, "Add").disabled]).toEqual([typed, true]);
      expect(words(view.out)).not.toContain("an own word counts");
    }
  });

  it("adds words, one or several, and removes them", async () => {
    const { view, type, now, draw } = await page({ own: ["nox"] });
    expect(button(view.out, "Add").disabled).toBe(true);
    await type("Night Owl, NOX, fuck, owlet");
    expect(button(view.out, "Add 2 words").disabled).toBe(false); // One is there, and one is a default that counts anywhere already.
    button(view.out, "Add 2 words").onClick();
    await settle();
    expect([now().own, one(view.out, "Field").props.value]).toEqual([["nox", "Night Owl", "owlet"], ""]);
    draw();
    // Enter adds too, and does not send the form around it.
    await type("dusk");
    const preventDefault = vi.fn();
    one(view.out, "Field").props.onKeyDown({ key: "Enter", preventDefault });
    await settle(), draw();
    expect([preventDefault.mock.calls.length, now().own.at(-1)]).toEqual([1, "dusk"]);
    press(view.out, "nox"), draw();
    expect(now().own).toEqual(["Night Owl", "owlet", "dusk"]);
    for (const wrong of ["!!!", "a".repeat(61)]) {
      await type(wrong);
      expect([!!one(view.out, "Field").props.wrong, button(view.out, "Add").disabled]).toEqual([true, true]);
    }
  });

  it("finds words of both kinds, also those that were taken out", async () => {
    const { view, type } = await page({ own: ["Shitake Inc"], out: ["shit"] });
    await type("SHIT");
    expect(lines(view.out)).toEqual(expect.arrayContaining(["Shitake Inc (own)", "shit (out)", "bullshit"]));
    expect(lines(view.out).every((line) => /shit/i.test(line))).toBe(true);
    await type("fuckyou");
    expect(lines(view.out)).toEqual(["fuck"]); // It is refused for that one.
    await type("lantern");
    expect([lines(view.out), words(view.out)]).toEqual([[], expect.stringContaining("“lantern” isn't on the list.")]);
    await type("lantern, teapot");
    expect(words(view.out)).toContain("None of them is on the list.");
  });

  it("finds a word however a person types it, and each word of a comma list", async () => {
    const { view, type } = await page();
    for (const [typed, found] of [["cabrón", "cabron"], ["Modérateur", "moderateur"], ["müşteri hizmetleri", "musterihizmetleri"], ["kill yourself", "killyourself"], ["sh1t", "shit"], ["s1ut", "slut"], ["f_u_c_k", "fuck"]] as const) {
      await type(typed);
      expect([typed, lines(view.out)]).toEqual([typed, expect.arrayContaining([found])]);
    }
    await type("ass, tit");
    expect(lines(view.out)).toEqual(expect.arrayContaining(["ass", "tit"]));
  });

  it("reads out only how many were found, not the list", async () => {
    const { view, type } = await page();
    const live = () => all(view.out, ({ props }) => props.role === "status")[0]!;
    expect(words(live())).toBe(""); // There from the start, so that a change is heard.
    await type("a");
    expect(words(live())).toBe(`${lines(view.out).length} found`);
    expect(all(live(), ({ type }) => type?.name === "Word")).toEqual([]);
  });

  it("only reads for who can't change it", async () => {
    const { view, type } = await page({ own: ["nox"], out: ["shit"] }, true);
    expect(all(view.out, ({ type }) => type?.name === "Button")).toEqual([]);
    expect(all(view.out, ({ props }) => props.role === "status")).toHaveLength(1); // Nothing about saving.
    expect(all(view.out, ({ type, props }) => type?.name === "Word" && !!props.onPress)).toEqual([]);
    expect(lines(view.out)).toEqual(expect.arrayContaining(["nox (own)", "shit (out)"]));
    await type("nox");
    expect(lines(view.out)).toEqual(["nox (own)"]);
    const drawn = (element: Element) => element.type(element.props);
    expect(all(drawn(word(view.out, "nox")), ({ type }) => type === "button")).toEqual([]);
  });

  it("saves with the form of the names", async () => {
    const { PlayerSettings } = await FILES["../src/player-settings.tsx"]!();
    const calls: unknown[] = [];
    vi.stubGlobal("fetch", async (_: string, init: { body: string }) => (calls.push(JSON.parse(init.body)), Response.json({ saved: true })));
    const names = { from: "server", number: "shared", longest: 20, spaces: false, characters: "plain", change_days: 7, refuse: [], allow: [], unblock: ["staff"] };
    const { BlockedNames } = await FILES["../src/blocked-names.tsx"]!();
    const settings = show<any>(() => PlayerSettings({ setup: { names, saves: null, checks: {} }, reload: async () => {} }));
    const inside = (element: Element) => show<any>(() => element.type(element.props));
    const form = inside(one(inside(one(settings.out, "PlayerNames")).out, "NamesForm"));
    const block = () => one(form.out, "BlockedNames").props;
    expect(block().unsaved).toBe(false);
    block().onChange({ own: ["nox"], out: ["staff", "shit"] });
    await settle();
    expect(calls).toEqual([]);
    // While it differs, the list says so, with the form's own button beside it.
    const said = show<any>(() => BlockedNames(block()));
    expect(words(one(said.out, "State", (props) => props.is === "warn"))).toBe("Not saved yet");
    expect(one(said.out, "Button", (props) => props.type === "submit").props.disabled).toBe(false);
    const field = vi.fn();
    const press = (keyboard: boolean) => block().unsaved.props.onClick({ currentTarget: { matches: () => keyboard, form: { querySelector: () => ({ focus: field }) } } });
    press(false), expect(field).not.toHaveBeenCalled();
    press(true), expect(field).toHaveBeenCalledOnce();
    one(form.out, "form").props.onSubmit({ preventDefault() {} });
    await settle();
    expect(calls).toEqual([{ names: { ...names, refuse: ["nox"], unblock: ["staff", "shit"] }, check: false }]);
  });

  it("shows the list to who can't change the settings, to read", async () => {
    const { Settings } = await FILES["../src/settings.tsx"]!();
    const { NamesSeen } = await FILES["../src/blocked-names.tsx"]!();
    Object.assign(may, { manage: false, clear: false, own: false }); // A member and a viewer.
    const page = show<any>(() => Settings());
    Object.assign(may, { manage: true, clear: true, own: true });
    expect(words(page.out)).toContain("You can see its limits, its blocked names,");
    one(page.out, "NamesSeen");
    vi.stubGlobal("fetch", async () => new Promise<Response>(() => {}));
    const part = show<any>(() => NamesSeen()).out.props.children({ names: { refuse: ["nox"], unblock: [] } });
    expect(one(part, "BlockedNames").props).toEqual({ own: ["nox"], out: [] });
    expect(words(show<any>(() => NamesSeen()).out.props.children({ names: null }))).toBe("Player names are off.");
  });
});
