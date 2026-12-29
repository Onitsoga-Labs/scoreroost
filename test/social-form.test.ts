import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cardChoices, canOpen, groupDraft, linksDraft, opensMore, readGroup, readLinks, wrongPlace } from "../src/social-form";
import { describeRules } from "../worker/app-object/setup";
import { group, setup } from "../worker/schemas";
import type { GroupLine } from "../worker/contract";
import { all, mount, one, settle, words } from "./hooks";
import { inside, saved } from "./social";

/* Invites, links, groups and cards on our pages: what each state says, what a press sends, and that the forms take what the server takes. */

let app: any;
const tell = vi.fn();
vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hooks")).hooks }));
vi.mock("react-dom", async (original) => ({ ...(await original<object>()), flushSync: (run: () => void) => run() }));
vi.mock("react-router", async (original) => ({ ...(await original<object>()), useLocation: () => ({ hash: "", key: "one", pathname: "/app/a1", search: "" }) }));
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }), Words: () => null }));
vi.mock("../src/shell", () => ({ useApps: () => ({}), useStudio: () => ({}), useMe: () => ({}) }));
vi.mock("../src/tell", async (original) => ({ ...(await original<object>()), tell }));
const social = (await Object.values(import.meta.glob<Record<string, any>>("../src/social.tsx"))[0]!());

const PLAIN = { friends: "codes", invites: null, invite_links: null, groups: [], groups_ending: false, player_cards: null, recent_players: null, privacy_url: null, streaks: [], currencies: [], goals: [], counters: [], rules: [], leagues: [], segments: [] };
const CITY: GroupLine = { key: "city", title: "City", from: "player", values: ["lisbon", "porto"], least: 10, open: false, off: false };
const LINKS = { days: 14, web: "https://game.example/?invite={code}" };

let calls: { url: string; body: any }[];
let answer: (url: string) => unknown;
const views: { end: () => void }[] = [];
const show = (run: () => any) => {
  const view = mount(run);
  views.push(view);
  return view;
};
/** One of the settings, drawn by itself with this setup. */
const turn = (name: string, more: object) => {
  const part = show(() => social.SocialPart({ setup: { ...PLAIN, ...more }, reload: async () => {} }));
  const found = one(part.out, name);
  return show(() => found.type({ ...found.props, numbers: { data: { open_links: 3, referrals: 10_000, groups: { city: 4 } }, reload: async () => {} } }));
};
const inner = (tree: unknown, name: string) => {
  const found = one(tree, name);
  return show(() => found.type(found.props));
};
const button = (tree: unknown, label: string) => one(tree, "Button", (props) => words(props.children).startsWith(label)).props;
/** The foot of a form that changes something which is stored. */
const row = (tree: unknown, label: string) => one(tree, "SaveRow", (props) => words(props.children) === label).props;
const submit = (tree: unknown) => one(tree, "form").props.onSubmit({ preventDefault() {} });
const sent = () => calls.filter(({ body }) => body).map(({ body }) => body);

beforeEach(() => {
  app = { id: "a1", name: "Nest", status: "live", ahead: 0, for_children: false, workspace: { id: "w", name: "Night Owl" }, may: { manage: true, clear: true }, boards: [] };
  calls = [];
  answer = () => ({});
  tell.mockClear();
  vi.stubGlobal("document", { visibilityState: "visible", querySelector: () => null, getElementById: () => null, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("fetch", async (url: string, init: { body?: string }) => (calls.push({ url, body: init.body && JSON.parse(init.body) }), Response.json(answer(url))));
});
afterEach(() => {
  for (const view of views.splice(0)) view.end();
  vi.unstubAllGlobals();
});

describe("what the page gets", () => {
  it("has each setting as a save takes it, and nothing while all is off", async () => {
    await inside("page", (store) => {
      const none = describeRules(store);
      expect(none).toMatchObject({ invites: null, invite_links: null, groups: [], groups_ending: false, player_cards: null, recent_players: null });
      saved(store, { friends: "codes", invites: { minutes: 5 }, invite_links: LINKS, groups: [CITY], player_cards: {}, recent_players: true });
      const { invites, invite_links, groups, player_cards, recent_players } = describeRules(store);
      expect({ invites, invite_links, groups, player_cards, recent_players }).toEqual({ invites: { minutes: 5 }, invite_links: LINKS, groups: [CITY], player_cards: { level: null, goals: [], numbers: [] }, recent_players: { players: 20, days: 7 } });
      saved(store, { invites, invite_links, groups, player_cards, recent_players }); // It goes back as it came.
      saved(store, { groups: [{ ...CITY, off: true }] });
      expect(describeRules(store).groups_ending).toBe(true);
    });
  });
});

describe("the forms", () => {
  it("take the addresses that the server takes, and no other", () => {
    const of = (name: "open" | "web", text: string) => setup.safeParse({ invite_links: { days: 7, [name]: text } }).success;
    for (const text of [
      "https://game.example/?invite={code}", "https://game.example/{code}/x", "https://game.example/", "https://{code}.game.example/", "http://game.example/{code}", "https://game/{code}", "https://me:pw@game.example/{code}",
      "https://game.example/{code}/{code}", "mygame://join/{code}", "MyGame://{code}", "javascript://x/{code}", "intent://{code}", "ms-settings://{code}", "my game://{code}", "mygame://a b/{code}", "ab://{code}", `https://game.example/{code}/${"x".repeat(300)}`, "{code}",
    ]) {
      expect([text, !wrongPlace(text, true)]).toEqual([text, of("open", text)]);
      expect([text, !wrongPlace(text)]).toEqual([text, of("web", text)]);
    }
  });

  it("read links back as they were, and wait for a field that is missing", () => {
    for (const links of [{ days: 14 }, LINKS, { days: 1, open: "mygame://{code}", referral: { on: null, counts_as: "joined", most: 3 } }, { days: 90, referral: { on: "level", counts_as: "joined", most: 100 } }]) {
      const to = readLinks(linksDraft(links));
      expect(to).toEqual(links);
      expect(setup.safeParse({ invite_links: to }).success).toBe(true);
    }
    const draft = linksDraft({ days: 14 });
    expect([{ days: "91" }, { days: "" }, { counts: true }, { counts: true, counts_as: "a" }, { counts: true, counts_as: "a b", by: "server" as const }].map((some) => readLinks({ ...draft, ...some }))).toEqual([null, null, null, null, null]);
    expect(readLinks({ ...draft, counts: true, counts_as: "joined", by: "server" })).toEqual({ days: 14, referral: { on: null, counts_as: "joined", most: 10 } });
  });

  it("read groups that the server takes, and know which change lets more people in", () => {
    const draft = groupDraft(CITY);
    expect(readGroup(draft)).toEqual({ ...CITY, forget_days: null }); // Null and not nothing, or an emptied field would change nothing.
    expect([" 7 ", "0", "91", "x"].map((forget) => readGroup({ ...draft, forget })?.forget_days)).toEqual([7, undefined, undefined, undefined]);
    expect(readGroup(groupDraft({ ...CITY, forget_days: 7 }))).toEqual({ ...CITY, forget_days: 7 });
    for (const some of [{}, { from: "server" as const, values: "" }, { from: "server" as const, open: true }, { open: true }, { least: "2" }, { least: "9", open: true }]) expect(group.safeParse(readGroup({ ...draft, ...some })).success).toBe(true);
    expect([{ values: "" }, { values: "São Paulo" }, { least: "1" }, { title: " " }, { key: "a b" }, { values: Array.from({ length: 301 }, (_, i) => `v${i}`).join("\n") }].map((some) => readGroup({ ...draft, ...some }))).toEqual([null, null, null, null, null, null]);
    expect([canOpen(draft), canOpen({ ...draft, least: "9" }), canOpen({ ...draft, from: "server" })]).toEqual([true, false, false]);
    expect([opensMore(undefined, { ...CITY, open: true }), opensMore(CITY, { ...CITY, open: true }), opensMore({ ...CITY, open: true }, CITY)]).toEqual([false, true, false]);
  });

  it("offer for a card what the server takes", async () => {
    await inside("choices", (store) => {
      const boards = [{ key: "open", title: "Open", mode: "best", public: true }, { key: "closed", title: "Closed", mode: "best", public: false }];
      saved(store, {
        boards,
        currencies: [{ key: "xp", title: "XP", levels: { first: 10 } }, { key: "gems", title: "Gems" }],
        goals: [{ key: "seen", title: "Seen", steps: [{ on: "a", count: 1 }] }, { key: "hush", title: "Hush", secret: true, steps: [{ on: "a", count: 1 }] }, { key: "all", title: "All", for: "everyone", steps: [{ on: "a", count: 1 }] }],
        streaks: [{ key: "daily", title: "Daily", on: "a" }],
        counters: [{ key: "lives", title: "Lives" }, { key: "luck", title: "Luck", secret: true }, { key: "sum", title: "Sum", for: "everyone" }],
      });
      const { levels, goals, numbers } = cardChoices(describeRules(store) as any, boards.map((board) => ({ ...board, archived: false })) as any);
      expect([levels.map(({ key }) => key), goals.map(({ value }) => value), numbers.map(({ value }) => value)]).toEqual([["xp"], ["seen"], ["board.open", "streak.daily", "balance.xp", "balance.gems", "counter.lives"]]);
      saved(store, { player_cards: { level: "xp", goals: ["seen"], numbers: numbers.slice(0, 4).map(({ value }) => value) } });
      saved(store, { player_cards: { numbers: ["counter.lives"] } });
    });
  });
});

describe("the settings", () => {
  it("ask before a feature goes on, with the sentence for the notice, and send only that setting", async () => {
    for (const [name, title, body] of [["Invites", "Turn on invites to play?", { invites: { minutes: 10 } }], ["Recent", "Turn on recent players?", { recent_players: { players: 20, days: 7 } }], ["Links", "Turn on invite links?", { invite_links: { days: 14 } }], ["Cards", "Turn on player cards?", { player_cards: { level: null, goals: [], numbers: [] } }]] as const) {
      calls = [];
      const view = turn(name, {});
      one(view.out, "Turn").props.onChange(true);
      await settle();
      expect(sent()).toEqual([]);
      const asked = inner(view.out, "BeforeOn");
      const ask = one(asked.out, "Ask").props;
      expect([ask.title, words(asked.out)]).toEqual([title, expect.stringContaining("privacy notice")]);
      await ask.onYes();
      await settle();
      expect(sent()).toEqual([{ ...body, check: false }]);
      expect(() => one(view.out, "BeforeOn")).toThrow();
    }
  });

  it("ask before one goes off whose settings go with it, and not when there is nothing to lose", async () => {
    for (const [name, title, full, bare] of [["Links", "Turn off invite links?", { invite_links: LINKS }, { invite_links: { days: 14 } }], ["Cards", "Turn off player cards?", { player_cards: { level: null, goals: ["win"], numbers: [] } }, { player_cards: { level: null, goals: [], numbers: [] } }]] as const) {
      const off = { [Object.keys(full)[0]!]: null, check: false };
      calls = [];
      one(turn(name, bare).out, "Turn").props.onChange(false);
      await settle();
      expect(sent()).toEqual([off]);
      calls = [];
      const view = turn(name, full);
      one(view.out, "Turn").props.onChange(false);
      await settle();
      expect(sent()).toEqual([]);
      const ask = one(inner(view.out, "BeforeOff").out, "Ask").props;
      expect([ask.title, words(ask.children)]).toEqual([title, expect.stringMatching(/also deletes the settings/)]);
      await ask.onYes();
      await settle();
      expect(sent()).toEqual([off]);
      expect(() => one(view.out, "BeforeOff")).toThrow();
    }
  });

  it("save the size of the list of recent players, and only numbers that the server takes", async () => {
    calls = [];
    const view = turn("Recent", { recent_players: { players: 20, days: 7 } });
    const type = (label: string, to: string) => all(view.out, ({ type }) => type.name === "Num").find(({ props }) => props.label === label)!.props.onChange(to);
    const button = () => row(view.out, "Save the list").disabled;
    const send = () => all(view.out, ({ type }) => type === "form")[0]!.props.onSubmit({ preventDefault() {} });
    expect(button()).toBe(true);
    type("Days they stay", "91");
    await settle();
    expect(button()).toBe(true);
    send();
    type("Days they stay", "30");
    type("People in the list", "50");
    await settle();
    expect(button()).toBe(false);
    send();
    await settle();
    expect(sent()).toEqual([{ recent_players: { players: 50, days: 30 }, check: false }]);
  });

  it("count again after a save", async () => {
    const part = show(() => social.SocialPart({ setup: { ...PLAIN, groups: [CITY] }, reload: async () => {} }));
    await settle();
    const counts = () => calls.filter(({ url }) => url.endsWith("/social")).length;
    const before = counts();
    await one(part.out, "Groups").props.reload();
    expect(counts()).toBe(before + 1);
  });

  it("show the time of an invite in its largest unit, and save it in minutes", async () => {
    for (const [minutes, time, unit] of [[10_080, "7", "days"], [120, "2", "hours"], [90, "90", "minutes"]] as const) {
      const { out } = turn("Invites", { invites: { minutes } });
      expect([one(out, "Num").props.value, one(out, "Pick").props.value, row(out, "Save the time").disabled]).toEqual([time, unit, true]);
    }
    const view = turn("Invites", { invites: { minutes: 10 } });
    one(view.out, "Num").props.onChange("8");
    one(view.out, "Pick").props.onChange("days");
    await settle();
    expect([one(view.out, "Num").props.most, row(view.out, "Save the time").disabled]).toEqual([7, true]); // 8 days are too long.
    one(view.out, "Num").props.onChange("3");
    await settle();
    submit(view.out);
    await settle();
    expect(sent()).toEqual([{ invites: { minutes: 4320 }, check: false }]);
  });

  it("wait for friends where they need them, and say so", () => {
    for (const name of ["Invites", "Recent"]) {
      const view = turn(name, { friends: null });
      expect(one(view.out, "Turn").props.disabled).toBe(true);
      expect(words(inner(view.out, "NeedsFriends").out)).toMatch(/need friends/);
    }
    expect(one(turn("Links", { friends: null }).out, "Turn").props.disabled).toBe(false);
  });

  it("take no change while the app is not live", () => {
    app.status = "suspended";
    for (const [name, now] of [["Invites", { invites: { minutes: 5 } }], ["Links", { invite_links: LINKS }], ["Cards", { player_cards: { level: null, goals: [], numbers: [] } }]] as const) expect([name, one(turn(name, now).out, "Turn").props.disabled]).toEqual([name, true]);
    const groups = turn("Groups", { groups: [CITY] });
    expect(all(groups.out, ({ type }) => type.name === "Button").map(({ props }) => props.disabled)).toEqual([true, true, true]);
  });

  it("show how many new players count, and where the count stops", () => {
    const view = turn("Links", { invite_links: LINKS });
    expect(words(inner(view.out, "Figures").out)).toMatch(/Links that work now3.*10,000 or more/);
  });

  it("show the page behind a link that works, is used up, ended or is wrong", async () => {
    answer = () => ({ profile: { headline: "Fly far", platforms: [{ platform: "ios", url: "https://apps.apple.com/app/1" }, { platform: "android" }] } });
    const page = (links: object) => inner(inner(turn("Links", { invite_links: links }).out, "LinksForm").out, "Behind");
    const view = page({ ...LINKS, referral: { on: "a", counts_as: "b", most: 1 } });
    await settle();
    expect(words(view.out)).toMatch(/A friend invites you to play Nest.*Fly far.*Play in the browser.*game\.example.*Get it for .*Your code/);
    const pick = () => one(view.out, "Pick").props;
    expect(pick().options.map(({ value }: any) => value)).toEqual(["works", "full", "ended", "wrong"]);
    pick().onChange("full");
    await settle();
    expect(words(view.out)).toMatch(/A friend invites you.*no one counts any more/);
    for (const state of ["ended", "wrong"]) {
      pick().onChange(state);
      await settle();
      expect(words(view.out)).toMatch(/This link doesn’t work/);
      expect(words(view.out)).not.toMatch(/A friend invites you/);
    }
    // Without an address the code comes first, and the page says that there is no button.
    answer = () => ({ profile: null });
    const bare = page({ days: 14 });
    await settle();
    expect(words(bare.out)).toMatch(/Your code.*Add a store address/);
    expect(words(one(bare.out, "Fold").props.side)).toBe("no button yet"); // Seen while the preview is shut.
    expect(one(bare.out, "Pick").props.options).toHaveLength(3);
  });
});

describe("the groups", () => {
  it("start with a sentence, and take three at most", () => {
    expect(words(turn("Groups", {}).out)).toMatch(/No groups yet\. Players rank against everyone/);
    const full = turn("Groups", { groups: ["a", "b", "c"].map((key) => ({ ...CITY, key })) });
    expect(words(full.out)).toMatch(/3 kinds of groups/);
    expect(() => button(full.out, "Add")).toThrow();
    app.for_children = true;
    expect(() => button(turn("Groups", {}).out, "Add")).toThrow();
  });

  it("ask before one goes off, because that deletes who is in it", async () => {
    const view = turn("Groups", { groups: [CITY] });
    expect(words(view.out)).toMatch(/4 players are in a group/);
    button(view.out, "Turn off").onClick();
    await settle();
    expect(sent()).toEqual([]);
    const ask = one(view.out, "Ask").props;
    expect([ask.title, words(ask.children)]).toEqual(["Turn off City?", expect.stringMatching(/for 4 players\. You can't undo it/)]);
    await ask.onYes();
    await settle();
    expect(sent()).toEqual([{ groups: [{ ...CITY, off: true }], check: false }]);
    expect(() => one(view.out, "Ask")).toThrow();
  });

  it("keep the question open with the reason when the save fails", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ error: "groups_ending", message: "Full." }, { status: 409 }));
    const view = turn("Groups", { groups: [CITY] });
    button(view.out, "Turn off").onClick();
    await settle();
    await one(view.out, "Ask").props.onYes();
    await settle();
    expect(one(view.out, "Ask").props.problem).toMatchObject({ message: "Full." });
  });

  it("let one that is off come back only when its old values are gone", () => {
    const off = { ...CITY, off: true };
    expect(button(turn("Groups", { groups: [off], groups_ending: true }).out, "Turn on").disabled).toBe(true);
    expect(button(turn("Groups", { groups: [off] }).out, "Turn on").disabled).toBe(false);
  });

  it("keep who chooses while somebody is in one", async () => {
    const choices = async (group: GroupLine) => {
      const view = turn("Groups", { groups: [group] }); // Four players are in city.
      button(view.out, "Change").onClick();
      await settle();
      return one(inner(view.out, "GroupForm").out, "Pick").props;
    };
    const [full, bare] = [await choices(CITY), await choices({ ...CITY, key: "club" })];
    expect([full.hint, full.options.map(({ disabled }: any) => disabled)]).toEqual([expect.stringMatching(/Turn the group off first/), [true, true]]);
    expect([bare.hint, bare.options.map(({ disabled }: any) => disabled)]).toEqual([false, [false, false]]);
  });

  it("say what an end does to those who are in one, and warn when it comes sooner", async () => {
    const says = async (group: GroupLine, days: string) => {
      const view = turn("Groups", { groups: [group] });
      button(view.out, "Change").onClick();
      await settle();
      const form = inner(view.out, "GroupForm");
      one(form.out, "Num", (props) => props.optional).props.onChange(days);
      await settle();
      return words(form.out);
    };
    expect(await says(CITY, "7")).toMatch(/The 4 players who are in one now keep it for 7 days from today/);
    const less = await says({ ...CITY, forget_days: 30 }, "7");
    expect([/sooner than before/.test(less), /from today/.test(less), /sooner/.test(await says({ ...CITY, forget_days: 7 }, "30"))]).toEqual([true, false, false]);
  });

  it("ask before a closed one opens to anyone, and a new one asks nothing", async () => {
    const view = turn("Groups", { groups: [CITY] });
    button(view.out, "Change").onClick();
    await settle();
    const form = inner(view.out, "GroupForm");
    expect(row(form.out, "Save the group").disabled).toBe(true); // Nothing changed.
    one(form.out, "Check").props.onChange(true);
    await settle();
    submit(form.out);
    await settle();
    expect(sent()).toEqual([]);
    expect(one(form.out, "Ask").props.title).toBe("Open City to anyone?");
    await one(form.out, "Ask").props.onYes();
    await settle();
    expect(sent()).toEqual([{ groups: [{ ...CITY, open: true, forget_days: null }], check: false }]);
    expect(() => one(view.out, "GroupForm")).toThrow();

    calls = [];
    button(view.out, "Add").onClick();
    await settle();
    const made = inner(view.out, "GroupForm");
    const field = (label: string) => one(made.out, "Field", (props) => props.label === label).props;
    field("Title").onChange("My School");
    await settle();
    expect(field("Key").value).toBe("my-school");
    field("Groups to choose from").onChange("north\n north \nsouth");
    await settle();
    submit(made.out);
    await settle();
    expect(sent()).toEqual([{ groups: [{ key: "my-school", title: "My School", from: "player", values: ["north", "south"], least: 10, open: false, forget_days: null, off: false }], check: false }]);
  });
});

describe("the buttons that turn a group on", () => {
  it("show the press on the one that was pressed, and no other", async () => {
    const view = turn("Groups", { groups: [{ ...CITY, off: true }, { ...CITY, key: "school", title: "School", off: true }] });
    const buttons = () => all(view.out, ({ type }) => type.name === "Button").filter(({ props }) => words(props.children).startsWith("Turn on")).map(({ props }) => [props.busy, props.failed, props.disabled]);
    let refuse!: () => void;
    vi.stubGlobal("fetch", () => new Promise((done) => (refuse = () => done(Response.json({ error: "internal", message: "No." }, { status: 500 })))));
    all(view.out, ({ type }) => type.name === "Button").find(({ props }) => words(props.children).startsWith("Turn on"))!.props.onClick();
    await settle();
    expect(buttons()).toEqual([[true, false, false], [false, false, true]]);
    refuse();
    await settle();
    expect(buttons()).toEqual([[false, true, false], [false, false, false]]);
  });
});

describe("a card", () => {
  it("takes what is picked from the list only, and shows it on a made-up player", async () => {
    const goals = [{ key: "win", title: "First win", steps: [], off: false }];
    const form = inner(turn("Cards", { player_cards: { level: null, goals: [], numbers: [] }, goals }).out, "CardForm");
    const list = inner(form.out, "OnCard");
    const field = () => one(list.out, "Suggest").props;
    field().onChange("wi");
    await settle();
    expect(button(list.out, "Add").disabled).toBe(true);
    field().onChange("win");
    await settle();
    button(list.out, "Add").onClick({ currentTarget: null });
    await settle();
    expect(words(form.out)).toMatch(/A made-up player.*First win/);
    submit(form.out);
    await settle();
    expect(sent()).toEqual([{ player_cards: { level: null, goals: ["win"], numbers: [] }, check: false }]);
  });

  it("offers no numbers in a game made for children", () => {
    app.for_children = true;
    const form = inner(turn("Cards", { player_cards: { level: null, goals: [], numbers: [] } }).out, "CardForm");
    expect(all(form.out, ({ type }) => type.name === "OnCard")).toHaveLength(1);
    expect(words(form.out)).toMatch(/made for children shows no numbers/);
  });
});

describe("for somebody who only reads", () => {
  const seen = async (more: object) => {
    answer = (url) => (url.endsWith("/setup") ? { ...PLAIN, ...more } : { open_links: 2 });
    const view = show(() => social.SocialSeen());
    await settle();
    const { from, children } = one(view.out, "Loaded").props;
    const data = children(from.data);
    return show(() => data.type(data.props));
  };
  it("says what is on, without one control", async () => {
    app.may = { manage: false, clear: false };
    const view = await seen({ invite_links: { ...LINKS, referral: { on: "a", counts_as: "b", most: 10 } }, groups: [CITY, { ...CITY, key: "old", title: "Old", off: true }] });
    await settle();
    expect(words(view.out)).toMatch(/invite links that work for 14 days.*Up to 10 new players.*City:/);
    expect(words(view.out)).not.toMatch(/Old/);
    expect(all(view.out, ({ type }) => ["Button", "Turn", "Switch", "form"].includes(type.name ?? type))).toEqual([]);
    expect(words(inner(view.out, "Figures").out)).toMatch(/Links that work now2/);
  });
  it("says that all is off, and counts nothing", async () => {
    const view = await seen({});
    expect(words(view.out)).toMatch(/All of it is off/);
    expect(calls.filter(({ url }) => url.endsWith("/social"))).toEqual([]);
  });
});

describe("the page of a player", () => {
  const HAS = { groups: { city: "lisbon" }, open_links: 2, referred: 1, no_invites: true, no_groups: false, no_recent: false };
  it("shows nothing for a player who has nothing", async () => {
    answer = () => ({ groups: {}, open_links: 0, referred: 0, no_invites: false, no_groups: false, no_recent: false });
    const view = show(() => social.SocialOf({ player: "ann" }));
    await settle();
    expect(view.out).toBeNull();
  });
  it("ends the links after a question, and never puts the id in an address", async () => {
    answer = (url) => (url.endsWith("/links") ? { ended: 2 } : HAS);
    const view = show(() => social.SocialOf({ player: "ann" }));
    await settle();
    expect(words(view.out)).toMatch(/lisbon.*Links that work now2.*Said no to invites to play/);
    button(view.out, "End the links").onClick();
    await settle();
    await one(view.out, "Ask").props.onYes();
    await settle();
    expect(calls.map(({ url }) => url)).toEqual(["social", "links", "social"].map((name) => `/api/apps/a1/players/${name}`));
    expect(calls.every(({ body }) => body.player === "ann")).toBe(true);
    expect(tell).toHaveBeenCalledWith("2 links ended.");
  });
  it("has no buttons for who may not clear", async () => {
    app.may = { manage: false, clear: false };
    answer = () => HAS;
    const view = show(() => social.SocialOf({ player: "ann" }));
    await settle();
    expect(all(view.out, ({ type }) => type.name === "Button")).toEqual([]);
  });
});
