import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Element, all, mount, one, settle, viewOf, words } from "./hooks";

/* The numbers by platform and store, and the filter of the two lists of players, pressed without a browser (test/hooks.ts). The server is made up. */

let app: any;
vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hooks")).hooks }));
vi.mock("react-router", async (original) => ({
  ...(await original<object>()),
  useParams: () => ({ key: "away" }),
  useLocation: () => ({ hash: "", key: "one", pathname: "/app/a1", search: "" }),
  useNavigate: () => () => {},
}));
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }), Words: () => null, SendAction: () => null, Sample: () => null, useFirst: () => ({}), why: () => "", short: (day: string) => day }));
vi.mock("../src/shell", () => ({ useApps: () => ({ data: { apps: [] }, reload: async () => {} }), useStudio: () => ({}), useMe: () => ({}) }));
vi.mock("../src/tell", async (original) => ({ ...(await original<object>()), tell: () => {} }));

// By a glob, as in test/kit.test.ts: the types of a browser are not here.
const PAGES = import.meta.glob<Record<string, any>>("../src/{analytics,players,segments}.tsx");
const page = (name: string) => PAGES[`../src/${name}.tsx`]!();

let urls: string[];
let answer: (url: URL) => unknown;
const views: { end: () => void }[] = [];
const show = <T>(run: () => T) => {
  const view = mount(run);
  views.push(view);
  return view;
};
const named = (tree: unknown, name: string) => all(tree, ({ type }) => type?.name === name);
const inside = (element: Element) => show<any>(() => element.type(element.props));
/** What the `Loaded` of a page shows. */
const loaded = (tree: unknown) => {
  const { props } = named(tree, "Loaded")[0]!;
  return props.from.data && props.children(props.from.data);
};
/** The filter as its choices, or null when it isn't there. */
const picker = (tree: unknown): any => named(inside(one(tree, "SourcePick")).out, "Pick")[0]?.props ?? null;
const labels = (tree: unknown) => picker(tree)?.options.map(({ label }: { label: string }) => label);

const source = (name: string, more: object = {}) => {
  const [platform, store = null] = name.split("/");
  return { source: name, platform, store, active: { today: 1, week: 2, month: 3 }, new: 4, returning: 5, opens: 6, ...more };
};
const DAYS = [{ day: "2026-12-27", active: 3, new: 1, returning: 2, opens: 4 }, { day: "2026-12-28", active: 1, new: 0, returning: 1, opens: 2 }];
const BOTH = {
  days: DAYS, active: { today: 1, yesterday: 3, week: 3, week_before: 0, month: 3, month_before: 0 }, span: { new: 1, returning: 3, opens: 6 }, before: { new: 0, returning: 0, opens: 0 },
  new_from: null, opens_from: "2026-12-01", actions: [{ action: "win", times: 2, amount: 2, by_day: [1, 1] }], other_actions: 0, actions_from: null, weeks: [],
};
const stats = (sources: object[]) => ({ ...BOTH, sources, days: DAYS.map((day) => ({ ...day, visitors: null })), visitors_month: null, countries: [{ country: "PT", opens: 6 }], other_countries: 0, platforms: [{ platform: "ios", opens: 6 }], goals: [] });
const player = (id: string, ...sources: string[]) => ({
  player: id, handle: id, name: null, tag: null, label: id, first_event_at: "2026-12-20T09:00:00Z", last_day: "2026-12-22", ...(sources.length && { sources: sources.map((name) => ({ ...source(name), first_day: "2026-12-20", last_day: null })) }),
});

beforeEach(() => {
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {}, getElementById: () => null, querySelector: () => null });
  app = { id: "a1", name: "Nest", status: "live", test_of: null, ahead: 0, for_children: false, workspace: { id: "w", name: "Night Owl" }, may: { boards: true, manage: true, clear: true }, boards: [] };
  urls = [];
  vi.stubGlobal("fetch", async (url: string) => {
    urls.push(url.replace("/api/apps/a1", ""));
    return Response.json(await answer(new URL(url, "https://x.test")));
  });
});
afterEach(() => {
  for (const view of views.splice(0)) view.end();
  vi.unstubAllGlobals();
});

describe("Analytics by source", () => {
  const open = async (sources: object[]) => {
    const { Analytics } = await page("analytics");
    answer = (url) => (url.pathname.endsWith("/stats") ? (url.searchParams.has("source") ? { ...BOTH, source: url.searchParams.get("source"), sources } : stats(sources)) : { online: false });
    const view = show(() => Analytics());
    await settle();
    return view;
  };

  it("puts the sources side by side, with everything first in the filter", async () => {
    const view = await open([source("ios"), source("windows/steam", { active: { today: 7, week: 8, month: 9 } }), source("web/other"), source("other")]);
    expect(labels(viewOf(view.out))).toEqual(["Everything", "iOS", "Windows, Steam", "Web, another store", "Other"]);
    const table = inside(one(loaded(viewOf(view.out)), "BySource")).out;
    const rows = all(table, ({ type }) => type === "tr").map((row) => all(row, ({ type }) => type === "th" || type === "td").map((cell) => words(cell)));
    expect(rows.slice(0, 3)).toEqual([["Source", "Active today", "This week", "This month", "New", "Return visits", "Opens"], ["iOS", "1", "2", "3", "4", "5", "6"], ["Windows, Steam", "7", "8", "9", "4", "5", "6"]]);
    // On a phone each value stands beside its name.
    expect(all(table, ({ type }) => type === "td").every(({ props }) => props["data-name"])).toBe(true);
    expect(words(table)).toContain("counts in both, and once in the total");
    expect(words(viewOf(view.out))).toContain("neither new nor returning on the others");
  });

  it("has neither the filter nor the table without a source, and no column of opens that nobody counted", async () => {
    const none = await open([]);
    expect(picker(viewOf(none.out))).toBeNull();
    expect(inside(one(loaded(viewOf(none.out)), "BySource")).out).toBeNull();
    const { out } = inside(one(loaded(viewOf((await open([source("ios", { opens: null })])).out)), "BySource"));
    expect(words(out)).not.toContain("Opens");
  });

  it("shows one source alone, says what it leaves out, and keeps the filter while it loads and after the source left the list", async () => {
    const view = await open([source("ios"), source("windows/steam")]);
    picker(viewOf(view.out)).onChange("windows/steam");
    await Promise.resolve();
    expect([loaded(viewOf(view.out)), labels(viewOf(view.out))]).toEqual([undefined, ["Everything", "iOS", "Windows, Steam"]]);
    await settle();
    expect(urls.at(-1)).toBe("/stats?days=30&source=windows%2Fsteam");
    const tree = ["", "coming-back", "actions", "opens"].map((at) => loaded(viewOf(view.out, at)));
    expect(["Tallies", "PlayersByDay", "OpensOf", "ComeBack", "Does"].map((name) => named(tree, name).length)).toEqual([1, 1, 1, 1, 1]);
    expect(["BySource", "VisitorsByDay", "Stops"].flatMap((name) => named(tree, name))).toEqual([]);
    expect(words(viewOf(view.out))).toContain("aren't shown by platform");
    // Its parts draw without what is only there for the whole app.
    expect(words(inside(one(tree, "OpensOf")).out)).not.toContain("Countries");
    expect(words(inside(one(tree, "Does")).out)).not.toContain("CSV");
    // An import writes no source, so its warning is about the whole app only. And who began elsewhere is no part of "New" here.
    const weeks = [{ week: "2026-12-21", joined: 2, after_7: null, after_30: null }];
    expect(words(inside({ ...one(tree, "ComeBack"), props: { weeks, there: " there" } }).out)).not.toContain("Imported");
    expect(words(inside({ ...one(tree, "ComeBack"), props: { weeks, there: "" } }).out)).toContain("Imported");
    expect(one(inside(one(tree, "PlayersByDay")).out, "Bars").props.parts).toEqual(["Returning", "First day in the game"]);
    expect(words(inside(one(tree, "Tallies")).out)).toBeDefined();
    answer = () => ({ ...BOTH, source: "windows/steam", sources: [] });
    one(viewOf(view.out), "Pick").props.onChange("7");
    await settle();
    expect([urls.at(-1), labels(viewOf(view.out))]).toEqual(["/stats?days=7&source=windows%2Fsteam", ["Everything", "Windows, Steam"]]);
  });

  it("answers each chart in words, from its own numbers", async () => {
    const view = await open([]);
    const drawn = (at: string, name: string, more = {}) => {
      const part = one(loaded(viewOf(view.out, at)), name);
      return words(inside({ ...part, props: { ...part.props, ...more } }).out);
    };
    expect(drawn("", "Tallies")).toContain("3 players played this week, 3 more than by this day last week.");
    expect(drawn("", "PlayersByDay")).toMatch(/1 player was new in these 30 days\. The busiest day was .*, with 3 players\./);
    expect(drawn("opens", "OpensOf")).toContain("Your game was opened 6 times in these 30 days, 6 more than in the 30 days before.");
    expect(drawn("actions", "Does")).toContain("“win” was done most: 2 times, 100% of all actions.");
    const week = (joined: number, after_7: number | null) => ({ week: "2026-12-14", joined, after_7, after_30: null });
    expect(drawn("coming-back", "ComeBack", { weeks: [week(9, null), week(6, 3), week(4, 1)] })).toContain("4 of 10 players came back 7 days or more after their first event. That is 40%.");
    expect(drawn("coming-back", "ComeBack", { weeks: [week(9, null)] })).toContain("It is too early to tell.");
  });
});

describe("what a new number or group leads to", () => {
  it("names the rules that are on and the values that use a segment", async () => {
    const { SegmentList } = await page("segments");
    const rules = [
      { key: "back", title: "Welcome back", off: false, when: { all: [["segment.away", "==", 1]] } },
      { key: "old", title: "Old", off: true, when: ["segment.away", "==", 1] },
      { key: "any", title: "Any", off: false, when: null },
    ];
    const config = [{ key: "speed", for: [{ segment: "away", value: 2 }] }, { key: "coins", for: null }];
    answer = (url) => (url.pathname.endsWith("/setup") ? { rules, config } : { segments: ["away", "rich"].map((segment) => ({ segment, title: segment, reads: "", off: false, size: null, players: null, counted_at: null })) });
    const view = show<any>(() => SegmentList());
    await settle();
    const uses = named(loaded(view.out), "Line").map((line) => inside(one(inside(line).out, "UsedBy")).out);
    expect(all(uses[0], ({ props }) => typeof props.to === "string").map(({ props }) => props.to)).toEqual(["/app/a1/rewards/rules#rules-back", "/app/a1/config#config-speed"]);
    expect(words(uses[1])).toContain("No rule or live config value uses it yet.");
  });

  it("leads to the switch of unique visitors only who can turn it on", async () => {
    const { Analytics } = await page("analytics");
    answer = (url) => (url.pathname.endsWith("/stats") ? stats([]) : { unique_visitors: false, online: false });
    const offered = async () => {
      const view = show(() => Analytics());
      await settle();
      return all(loaded(viewOf(view.out, "opens")), ({ props }) => props.to === "/app/a1/settings/players#visitors").length;
    };
    expect(await offered()).toBe(1);
    app.may = { ...app.may, manage: false };
    expect(await offered()).toBe(0);
  });
});

describe("the lists of players", () => {
  const LISTS = [
    ["players", "/players"],
    ["segments", "/segments/away/players"],
  ] as const;
  /** The newest players, or who is in a segment. */
  const list = async (name: "players" | "segments") => {
    const pages = await page(name);
    if (name === "players") return show<any>(() => pages.NewestList({ typed: "", today: false }));
    const view = show<any>(() => pages.SegmentPlayers());
    await settle();
    return inside(loaded(view.out));
  };
  const server = (named: string[], lines: object[], next: string | null = null) => {
    answer = (url) => {
      if (url.pathname.endsWith("/segments")) return { segments: [{ segment: "away", title: "Away", reads: "", off: false, size: null, players: null, counted_at: null }] };
      if (url.pathname.endsWith("/events")) return { events: [] };
      const of = url.searchParams.get("source");
      const sources = named.map((name) => source(name));
      if (of === "web") return { sources, ways: [], counts: { total: 0, new_today: 0, signed_in: 0, not_signed_in: 0 }, players: [], next: null };
      if (url.searchParams.has("from")) return { players: [player("older")], next: null };
      return { sources, ways: [], counts: { total: 2, new_today: 1, signed_in: 0, not_signed_in: 2 }, players: of ? [player("bob", of)] : lines, next: of ? null : next };
    };
  };

  for (const [name, path] of LISTS)
    it(`say where each player plays, and ${path} can be read for one source`, async () => {
      server(["ios", "windows/steam", "web"], [player("ann", "ios", "windows/steam"), player("bob")], "7");
      const view = await list(name);
      await settle();
      expect(labels(view.out)).toEqual(["Everything", "iOS", "Windows, Steam", "Web"]);
      const rows = () => named(loaded(view.out), "Lines")[0]!;
      const items = all(inside(rows()).out, ({ type }) => type === "li");
      expect(items.map((item) => named(item, "Signed").map((sign) => words(sign)))).toEqual([["iOS", "Windows, Steam"], []]);
      // A further page of all players isn't in the list of one source.
      one(loaded(view.out), "Button", ({ children }) => children === "Show more").props.onClick();
      await settle();
      expect(rows().props.list.map(({ player }: { player: string }) => player)).toEqual(["ann", "bob", "older"]);
      picker(view.out).onChange("windows/steam");
      await settle();
      expect(urls.at(-1)).toBe(`${path}?source=windows%2Fsteam`);
      expect(rows().props.list.map(({ player }: { player: string }) => player)).toEqual(["bob"]);
      picker(view.out).onChange("web");
      await settle();
      expect(words(loaded(view.out))).toMatch(/has played on Web\./);
      expect(labels(view.out)).toHaveLength(4);
    });

  it("have no filter with one source or none, and never read the numbers for it", async () => {
    server(["ios"], [player("ann", "ios")]);
    const single = await list("players");
    await settle();
    expect(picker(single.out)).toBeNull();
    server([], [player("ann")]);
    const none = await list("players");
    await settle();
    expect(picker(none.out)).toBeNull();
    expect(urls.filter((url) => url.startsWith("/stats"))).toEqual([]);
  });

  it("have no filter on the list of who played today", async () => {
    server(["ios", "web"], [player("ann", "ios")]);
    const { NewestList } = await page("players");
    const view = show<any>(() => NewestList({ typed: "", today: true }));
    await settle();
    expect([named(view.out, "SourcePick"), urls]).toEqual([[], ["/players?played=today"]]);
  });

  it("lead to a player's page that says where they play, and when they last did", async () => {
    const { PlaysOn } = await page("players");
    const sources = [{ ...source("windows/steam"), first_day: "2026-12-20", last_day: "2026-12-22" }, { ...source("ios"), first_day: "2026-12-21", last_day: null }];
    expect(all(show<any>(() => PlaysOn({ sources })).out, ({ props }) => props?.className === "row").map((line) => words(line))).toEqual([expect.stringMatching(/Windows, Steam\s*last on\s*2026-12-22/), expect.stringMatching(/iOS\s*no event there yet/)]);
  });
});

describe("the lists by who signed in", () => {
  const ways = (tree: unknown): any => named(inside(one(tree, "SignedInPick")).out, "Pick")[0]?.props ?? null;
  const line = (id: string, ...by: string[]) => ({ ...player(id), ...(by.length && { signs_in_with: by }) });
  const COUNTS = { total: 2, new_today: 1, signed_in: 1, not_signed_in: 1 };
  /** What the sign of a line says, with the sign itself pressed out. */
  const said = (item: Element) => named(item, "SignedIn").map((sign) => words(inside(sign).out).trim());

  it("say it on each line, count both, and ask the server for one kind", async () => {
    answer = (url) => {
      const by = url.searchParams.get("signed_in");
      const all = [line("ann", "play_games", "email"), line("bob")];
      return { sources: [], ways: ["play_games", "email"], counts: COUNTS, players: by === "steam" ? [] : by ? [all[0]] : all, next: null };
    };
    const { NewestList } = await page("players");
    const view = show<any>(() => NewestList({ typed: "", today: false }));
    await settle();
    expect(ways(view.out).options.map(({ label }: { label: string }) => label)).toEqual(["Everyone", "Not signed in", "Signed in", "With Google Play", "With email"]);
    const items = all(inside(named(loaded(view.out), "Lines")[0]!).out, ({ type }) => type === "li");
    expect(items.map(said)).toEqual([["Signed in with Google Play and email"], []]);
    expect(words(loaded(view.out))).toMatch(/2\s*players\s*in this app\s*\.\s*1\s*signed in and\s*1\s*did not/);
    expect(words(loaded(view.out))).toContain("send signed_in_with");
    ways(view.out).onChange("play_games");
    await settle();
    expect(urls.at(-1)).toBe("/players?signed_in=play_games");
    expect(words(loaded(view.out))).not.toContain("send signed_in_with"); // Everybody here did.
    ways(view.out).onChange("steam");
    await settle();
    expect(words(loaded(view.out))).toContain("This app has no player who signed in with Steam.");
    expect(ways(view.out).options.map(({ value }: { value: string }) => value)).toContain("steam"); // Or nobody could take it back.
  });

  it("have no such filter while nobody signed in, and none for today", async () => {
    answer = () => ({ sources: [], ways: [], counts: { ...COUNTS, signed_in: 0, not_signed_in: 2 }, players: [line("bob")], next: null });
    const { NewestList } = await page("players");
    const view = show<any>(() => NewestList({ typed: "", today: false }));
    await settle();
    expect(ways(view.out)).toBeNull();
    const today = show<any>(() => NewestList({ typed: "", today: true }));
    await settle();
    expect(named(today.out, "SignedInPick")).toEqual([]);
  });

  it("lead to a page that says how the server told it, and since when", async () => {
    const { SaidSignIns } = await page("players");
    const { out } = show<any>(() => SaidSignIns({ list: [{ signed_in_with: "play_games", since: "2026-12-28T09:00:00.000Z" }] }));
    expect(words(out)).toMatch(/Signed in at your server\s*With\s*Google Play\s*since\s*2026-12-28/);
  });
});
