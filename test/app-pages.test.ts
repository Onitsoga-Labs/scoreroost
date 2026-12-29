import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Element, all, mount, one, settle, viewOf, words } from "./hooks";

/* The pages of an app, pressed without a browser (test/hooks.ts). The server is made up: each test says what it answers. */

let app: any;
let params: Record<string, string> = {};
let query = "";
let path = "/app/a1";
let first: { board?: object; action?: string } = {};
const setQuery = vi.fn();
const tell = vi.fn<(text: string, action?: { label: string; run: () => void }) => void>();
vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hooks")).hooks }));
vi.mock("react-router", async (original) => ({
  ...(await original<object>()),
  useParams: () => params,
  useLocation: () => ({ hash: "", key: "one", pathname: path, search: "" }),
  useNavigate: () => () => {},
  useSearchParams: () => [new URLSearchParams(query), setQuery],
}));
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }), Words: () => null, SendAction: () => null, Sample: () => null, useFirst: () => first, why: () => "", short: (day: string) => new Date(day).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" }) }));
vi.mock("../src/shell", () => ({ useApps: () => ({ data: { apps: [] }, reload: async () => {} }), useStudio: () => ({}), useMe: () => ({}) }));
vi.mock("../src/tell", async (original) => ({ ...(await original<object>()), tell, tellProblem: ({ message }: { message: string }) => tell(message) }));
vi.mock("../src/picture", () => ({ redraw: async () => ({ fill: new Blob(["x"]), shape: "wide" }) }));

// By a glob, as in test/kit.test.ts: the types of a browser are not here.
const PAGES = import.meta.glob<Record<string, any>>("../src/{analytics,api,boards,events,feedback,keys,limits,ops/system,players,privacy,profile,progress,rewards,rule-form,screenshots,settings,share,teams,ui,unusual,waiting,webhooks}.{ts,tsx}");
const page = (name: string) => (PAGES[`../src/${name}.tsx`] ?? PAGES[`../src/${name}.ts`])!();

type Call = { url: string; method: string; body: any };
let calls: Call[];
let answer: (call: Call) => unknown;
/** An answer that waits until the test lets it go. */
const gate = () => {
  let open!: (value: unknown) => void;
  const held = new Promise((done) => (open = done));
  return { held, open };
};
const views: { end: () => void }[] = [];
const show = <T>(run: () => T) => {
  const view = mount(run);
  views.push(view);
  return view;
};
/** The component of an element that a page drew, shown by itself. */
const inside = (element: Element, more: () => object = () => ({})) => show<any>(() => element.type({ ...element.props, ...more() }));
/** A small document: one part with a heading, and a list whose lines have a button each. `on` is what has the keyboard, by its name, and `off` puts it somewhere else. */
const desk = (id: string) => {
  const named = (name: string) => ({ name, focus: () => (page.activeElement = it(name)) });
  const known: Record<string, ReturnType<typeof named>> = {};
  const it = (name: string) => (known[name] ??= named(name));
  const page: any = { body: it("body"), activeElement: it("body"), visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} };
  page.getElementById = (wanted: string) => (wanted === "work" ? it("work") : wanted === id ? { querySelector: () => it("heading"), scrollIntoView: () => {} } : null);
  vi.stubGlobal("document", page);
  return {
    heading: "heading",
    on: () => page.activeElement.name as string,
    off: (name: string) => (page.activeElement = it(name)),
    lines: (list: { current: unknown }, many: number) => (list.current = many ? { children: Array.from({ length: many }, (_, i) => ({ querySelector: () => it(`button ${i}`) })) } : null),
  };
};
/** What a `Loaded` shows once its answer is there. */
const loaded = (tree: unknown) => {
  const { from, children } = one(tree, "Loaded").props;
  return children(from.data);
};
const press = (tree: unknown, label: string) => one(tree, "Button", (props) => words(props.children).startsWith(label) || props["aria-label"] === label).props.onClick({ currentTarget: null });

beforeEach(() => {
  desk("");
  app = { id: "a1", name: "Nest", status: "live", test_of: null, ahead: 0, for_children: false, workspace: { id: "w", name: "Night Owl" }, may: { boards: true, manage: true, clear: true, messages: true }, boards: [] };
  params = {};
  query = "";
  path = "/app/a1";
  first = {};
  setQuery.mockClear();
  calls = [];
  tell.mockClear();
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

describe("a switch of a reward", () => {
  it("saves the line as it is now, and so does its Undo, so a newer change of somebody else stays", async () => {
    const { Rewards } = await page("rewards");
    let title = "First win";
    const goal = () => ({ key: "first", title, off: false, steps: [{ on: "win", count: 1 }], levels: null, gives: [], for: "player", resets: "never", reads: "", held: false, players: [] });
    answer = ({ method }) => (method === "GET" ? { streaks: [], currencies: [], goals: [goal()], counters: [], rules: [], leagues: [] } : { saved: true });
    const view = show(() => Rewards());
    await settle();
    const kinds = inside(one(loaded(view.out), "Kinds"));
    const switches = () => viewOf(kinds.out, "goals").props.switches;
    const old = goal(); // What the page read, and may hold for half a minute.
    const written = () => calls.filter(({ method }) => method === "POST").at(-1)!.body.goals[0];

    title = "First victory"; // A teammate, or an agent.
    await switches().turn("goals", old, true);
    expect(written()).toMatchObject({ title: "First victory", off: true });

    title = "The very first";
    tell.mock.calls.at(-1)![1]!.run();
    await settle();
    expect(written()).toMatchObject({ title: "The very first", off: false });
  });
});

it("names where points came from and went to, and calls nothing a board that is none", async () => {
  const { Rewards } = await page("rewards");
  const from = { "prize:daily": "Prize of the board “daily”", "tournament:friday-cup": "Tournament friday-cup: prizes and fees", "purchase:gems": "Bought at a store: gems", "refund:gems": "Refund of gems", "buy:hat": "Bought: hat", "code:spring": "Gift code spring", news: "Gifts in news", call: "Your server" };
  const coins = { key: "coins", title: "Coins", levels: null, reads: "" };
  answer = () => ({ streaks: [], currencies: [coins], goals: [], counters: [], rules: [], leagues: [], flow: Object.keys(from).map((source) => ({ currency: "coins", source, given: 5, taken: 1 })) });
  const view = show(() => Rewards());
  await settle();
  const currencies = inside(viewOf(inside(one(loaded(view.out), "Kinds")).out, "currencies"));
  const flow = inside(one(currencies.out, "Flow"));
  expect(all(flow.out, ({ type, props }) => type === "td" && props["data-name"] === "From").map((cell) => words(cell))).toEqual([...Object.values(from), "All sources"]);
});

describe("an event board", () => {
  it("does not offer a save that would do nothing, and says what is missing", async () => {
    const { EditBoard } = await page("boards");
    app.boards = [{ key: "cup", title: "Cup", mode: "best", order: "high", period: "once", starts: null, ends: null, ties: "shared", shown: { as: "number", decimals: 0, unit: null }, prizes: [], locked: false, reads: "" }];
    params = { board: "cup" };
    answer = () => ({ boards: [{ reads: "" }] });
    const form = inside(EditBoard());
    expect(one(form.out, "SaveRow").props.disabled).toBe(true);
    expect(words(form.out)).toContain("A board with fixed dates needs a start and an end.");
  });
});

describe("an open board page", () => {
  it("moves on to the new day, and stays on a day that the person chose", async () => {
    const { BoardPage } = await page("boards");
    app.boards = [{ key: "daily", title: "Daily", mode: "best", order: "high", period: "day", opens_before: 0, closes_after: 0, shown: { as: "number", decimals: 0, unit: null }, prizes: [], reads: "" }];
    params = { board: "daily" };
    answer = ({ url }) => (url.includes("/periods") ? { periods: [], next: null } : { list: [], of: 0, next: null });
    const places = inside(one(BoardPage(), "Places"));
    await settle();
    const asked = () => new URL(calls.filter(({ url }) => url.includes("/top?")).at(-1)!.url, "https://x.test").searchParams.get("period")!;
    const later = (day: string, by: number) => new Date(Date.parse(day) + by * 86_400_000).toISOString().slice(0, 10);
    const today = asked();

    app.ahead = 86_400_000; // Midnight went by.
    places.draw();
    await settle();
    expect(asked()).toBe(later(today, 1));

    press(one(places.out, "Perch").props.side, "Earlier");
    await settle();
    app.ahead = 2 * 86_400_000;
    places.draw();
    await settle();
    expect(asked()).toBe(today);
  });
});

describe("Undo of a message that is done", () => {
  it("says when it is refused", async () => {
    const { useMessages } = await page("feedback");
    answer = () => ({ done_at: "2026-12-24T10:00:00Z", ends_at: "2027-01-24T10:00:00Z" });
    const view = show<any>(() => useMessages(async () => {}));
    await view.out.finish.act("m1", true);
    answer = () => Response.json({ error: "no_message", message: "There is no such message." }, { status: 404 });
    tell.mock.calls.at(-1)![1]!.run();
    await settle();
    expect(tell.mock.calls.at(-1)![0]).toBe("There is no such message.");
  });
});

describe("the messages", () => {
  const message = (id: string) => ({ id, kind: "idea", text: id, sent_at: "2026-12-24T10:00:00Z", done_at: null, ends_at: "2027-03-24T10:00:00Z", player: `u_${id}`, handle: id });

  it("show each line once, ask for the next page with the cursor, and name the button that stops a player by its words", async () => {
    const { Feedback } = await page("feedback");
    answer = ({ url }) =>
      url.includes("/setup") ? { checks: {} } : { of: 3, marked: 0, empty_guests: 0, ...(url.includes("from=c1") ? { list: [message("b"), message("c")], next: null } : { list: [message("a"), message("b")], next: "c1" }) };
    const view = inside(one(Feedback(), "Messages"));
    await settle();
    press(loaded(view.out), "Show more");
    await settle();
    const drawn = loaded(view.out);
    expect(all(drawn, ({ type }) => type.name === "Message").map(({ props }) => props.one.id)).toEqual(["a", "b", "c"]);
    expect(all(drawn, ({ props }) => words(props.children) === "Show more")).toHaveLength(0);
    const stop = one(drawn, "Button", (props) => words(props.children).startsWith("Stop this player"));
    expect([words(stop), stop.props["aria-label"]]).toEqual(["Stop this player: u_a", undefined]);
  });
});

describe("the teams", () => {
  it("never show a team twice", async () => {
    const { Teams } = await page("teams");
    const team = (id: string) => ({ team: id, handle: id, label: id, members: 1, created_at: "2026-12-01T00:00:00Z" });
    answer = ({ url }) => (url.includes("from=2") ? { teams: [team("b"), team("c")], next: null } : { teams: [team("a"), team("b")], next: "2" });
    const view = inside(one(Teams(), "Every"));
    await settle();
    press(loaded(view.out), "Show more");
    await settle();
    expect(all(loaded(view.out), ({ type }) => type === "li").map(({ key }) => key)).toEqual(["a", "b", "c"]);
  });

  it("say in the empty list whether they are on, and lead to the settings only who may change them", async () => {
    const { Teams } = await page("teams");
    let teams: object | null = null;
    answer = ({ url }) => (url.includes("/setup") ? { teams } : { teams: [], next: null });
    const links = async () => {
      const view = inside(one(Teams(), "Every"));
      await settle();
      return all(loaded(view.out), ({ props }) => !!props.to).map(({ props }) => props.to);
    };
    expect(await links()).toEqual(["/app/a1/settings/players#teams"]);
    teams = { size: 20 };
    expect(await links()).toEqual(["/app/a1/boards"]);
    teams = null;
    app.may = { read: true };
    expect(await links()).toEqual([]);
  });
});

describe("a player's page", () => {
  const streak = (run: number) => ({ streak: "daily", title: "Daily", run, best: run, freezes: 0, every: "day", state: "open", last: null, warn_before: 0, day_starts: 0 });
  const points = { currency: "coins", title: "Coins", balance: 5, level: null, lines: [{ number: 4, amount: 5, reason: "on:win", at: "2026-12-24T10:00:00Z" }] };

  it("reads again after a change that comes while it reads, or it would keep the old numbers", async () => {
    const { Progress } = await page("progress");
    let run = 1;
    answer = () => ({ streaks: [streak(run)], currencies: [], goals: [] });
    const view = show<any>(() => Progress({ player: "u1" }));
    await settle();
    const changed = () => one(view.out, "Mend").props.onChanged() as Promise<void>;
    const shown = () => one(view.out, "Run").props.streak.run;

    const slow = gate();
    answer = () => slow.held;
    const first = changed();
    answer = () => ({ streaks: [streak(3)], currencies: [], goals: [] });
    const second = changed();
    slow.open({ streaks: [streak(2)], currencies: [], goals: [] });
    await Promise.all([first, second]);
    await settle();
    expect([shown(), calls.length]).toEqual([3, 3]);
  });

  it("says in words what was bought and which gift code paid", async () => {
    const { Progress } = await page("progress");
    const lines = ["buy:potion", "code:launch"].map((reason, i) => ({ number: i, amount: 5, reason, at: "2026-12-24T10:00:00Z" }));
    answer = () => ({ streaks: [], currencies: [points], goals: [] });
    const view = show<any>(() => Progress({ player: "u1" }));
    await settle();
    answer = () => ({ player: "u1", lines, next: null });
    const history = inside(one(view.out, "History"), () => ({ latest: 4 }));
    one(history.out, "details").props.onToggle({ currentTarget: { open: true } });
    await settle();
    expect(all(history.out, ({ props }) => /potion|launch/.test(String(props.children))).map(({ props }) => props.children)).toEqual(["bought `potion`", "with the gift code `launch`"]);
  });

  it("reads the history again after a change that comes during \"Show more\"", async () => {
    const { Progress } = await page("progress");
    answer = () => ({ streaks: [], currencies: [points], goals: [] });
    const view = show<any>(() => Progress({ player: "u1" }));
    await settle();
    let latest = 4;
    answer = () => ({ player: "u1", lines: points.lines, next: "n1" });
    const history = inside(one(view.out, "History"), () => ({ latest }));
    one(history.out, "details").props.onToggle({ currentTarget: { open: true } });
    await settle();

    const slow = gate();
    answer = ({ body }) => (body.from ? slow.held : { player: "u1", lines: points.lines, next: "n1" });
    press(history.out, "Show more");
    await settle();
    latest = 5; // Points were given.
    history.draw();
    const before = calls.length;
    slow.open({ player: "u1", lines: points.lines, next: null });
    await settle();
    expect(calls.slice(before).map(({ body }) => body.from)).toEqual([undefined]);
  });
});

describe("a save that is on its way", () => {
  it("leaves what the person types in the profile meanwhile", async () => {
    const { Profile } = await page("profile");
    const profile = { type: "game", name: "Nest", headline: null, description: null, categories: [], platforms: [], status: null, play_modes: [], price: null, languages: [], for_children: false, url: null, board: null, screenshots: [] };
    answer = ({ url }) => (url.includes("/listing") ? { listing: null, open: false, missing: [], use: {}, keys: [] } : url.includes("/public-keys") ? { keys: [] } : { profile });
    const view = show(() => Profile());
    await settle();
    const editor = inside(one(loaded(loaded(view.out)), "Editor"));
    const about = () => one(editor.out, "Field", (props) => props.label === "More about it").props;

    about().onChange("Short words");
    await settle();
    const slow = gate();
    answer = () => slow.held;
    one(editor.out, "form").props.onSubmit({ preventDefault: () => {} });
    await settle();
    about().onChange("Short words, and more");
    await settle();
    slow.open({ profile: { ...profile, description: "Short words" } });
    await settle();
    expect(about().value).toBe("Short words, and more");
  });
});

describe("more screenshots than there is room for", () => {
  it("says how many were left out", async () => {
    const { Screenshots } = await page("screenshots");
    const profile = { screenshots: Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, shape: "wide", alt: "A board." })) };
    const view = show(() => Screenshots({ profile, live: true, onSaved: async () => {} }));
    one(view.out, "input").props.onChange({ target: { files: ["a", "b", "c"], value: "" } });
    await settle();
    expect(words(one(view.out, "Wrong"))).toBe("Only 2 more fit. The other one was not added.");
  });
});

describe("a row of a form", () => {
  it("keeps its own key while it is edited and while others go, so that what its fields say goes with it", async () => {
    const { Conditions } = await page("rule-form");
    const [first, second] = [{ left: "1", op: ">=", right: "2" }, { left: "3", op: ">=", right: "4" }];
    const keys = (rows: object[]) => all(Conditions({ when: { any: false, rows }, onChange: () => {}, names: [], hint: "" }), ({ type }) => type.name === "Comparison").map(({ key }) => key);
    const [a, b] = keys([first, second]);
    expect(a).not.toBe(b);
    expect(keys([{ ...second, left: "30" }])).toEqual([b]);
    expect(JSON.stringify(second)).toBe('{"left":"3","op":">=","right":"4"}');
  });
});

describe("a read that nobody needs any more", () => {
  it("lets go of whoever waits for it, or their buttons stay off", async () => {
    const { useData } = await page("api");
    let path: string | null = "/api/apps/a1/players/reported";
    answer = () => ({ list: [] });
    const view = show<any>(() => useData(path));
    await settle();
    answer = () => gate().held;
    const ended = vi.fn();
    view.out.reload().then(ended);
    await settle();
    expect(ended).not.toHaveBeenCalled();
    path = null; // The last reported name is gone, so there is nothing to read.
    view.draw();
    await settle();
    expect(ended).toHaveBeenCalledTimes(1);
  });
});

describe("a page that reads by a timer", () => {
  it("reads once a minute after 10 minutes without a person, and at once when they are back", async () => {
    const { useData } = await page("api");
    const heard: Record<string, () => void> = {};
    Object.assign((globalThis as any).document, { addEventListener: (kind: string, run: () => void) => (heard[kind] = run), removeEventListener: (kind: string) => delete heard[kind] });
    vi.useFakeTimers();
    try {
      answer = () => ({ events: [] });
      const view = show<any>(() => useData("/api/apps/a1/events", 4000));
      const slow = show<any>(() => useData("/api/me", 300_000));
      const during = async (ms: number, url = "/api/apps/a1/events") => {
        const before = calls.filter((call) => call.url === url).length;
        await vi.advanceTimersByTimeAsync(ms);
        return calls.filter((call) => call.url === url).length - before;
      };
      await during(0);
      expect(await during(60_000)).toBe(15);
      await during(9 * 60_000);
      expect(await during(10 * 60_000)).toBe(10);
      expect(await during(10 * 60_000, "/api/me")).toBe(2); // Slower than that anyway.
      await during(30_000);
      heard.pointermove!();
      expect(await during(0)).toBe(1);
      expect(await during(60_000)).toBe(15);
      view.end();
      expect(heard.keydown).toBeDefined(); // One listener for all, until the last one goes.
      slow.end();
      expect(heard).toEqual({});
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a new secret key", () => {
  it("comes with the line that sets it and a call that it may make", async () => {
    const { TryKey } = await page("keys");
    vi.stubGlobal("location", { origin: "https://scores.test" });
    const key = `sr_sk_${"k".repeat(43)}`;
    const names = (tree: unknown) => all(tree, ({ type }) => ["Code", "Sample", "SendAction"].includes(type?.name)).map(({ type, props }) => (type.name === "Code" ? props.children : type.name));
    const drawn = (kind: string) => show<any>(() => TryKey({ value: key, kind }));
    const line = `export SCOREROOST_KEY="${key}"`;
    first = {};
    for (const kind of ["full", "send"]) expect(names(drawn(kind).out)).toEqual([line]); // Nothing takes an event yet.
    first = { action: "win" };
    expect(names(drawn("send").out)).toEqual([line, "SendAction"]);
    first = { board: { key: "daily" } };
    for (const kind of ["full", "send"]) expect(names(drawn(kind).out)).toEqual([line, "Sample"]);
    const read = drawn("read");
    expect(names(read.out)).toEqual([line, 'curl https://scores.test/v1/boards \\\n  -H "Authorization: Bearer $SCOREROOST_KEY"']);
    one(read.out, "Shell").props.onChange(true);
    await settle();
    expect(names(read.out)).toEqual([`$env:SCOREROOST_KEY = "${key}"`, 'Invoke-RestMethod https://scores.test/v1/boards `\n  -Headers @{ Authorization = "Bearer $env:SCOREROOST_KEY" }']);
  });
});

describe("a spending limit", () => {
  const products = ["rows_written", "worker_requests"];
  const said = (limits: Record<string, number>) => ({ begins: "2027-01-01", ends: "2027-02-01", rows_per_score: 9, own: Object.keys(limits).length > 0, may: app.may, lines: products.map((product) => ({ product, limit: limits[product] ?? null })) });
  const open = async (server: { limits: Record<string, number> }) => {
    const { SpendingLimits } = await page("limits");
    answer = ({ method, body }) => (method === "PUT" && (server.limits = body.limits ?? {}), said(server.limits));
    const view = show(() => SpendingLimits({ level: "app", path: "/api/apps/a1", live: true }));
    await settle();
    return inside(one(loaded(view.out), "Choice"));
  };
  const undo = async () => (tell.mock.calls.at(-1)![1]!.run(), await settle());

  it("leaves what a colleague set meanwhile, and so does its Undo", async () => {
    const server = { limits: { worker_requests: 5 } as Record<string, number> };
    const choice = await open(server);
    const { save } = one(choice.out, "LimitLines").props;
    server.limits = { worker_requests: 5, rows_written: 700 }; // A colleague, after this page read them.
    await save("worker_requests", 9);
    expect(server.limits).toEqual({ worker_requests: 9, rows_written: 700 });
    server.limits = { worker_requests: 9, rows_written: 800 };
    await undo();
    expect(server.limits).toEqual({ worker_requests: 5, rows_written: 800 });
    await save("worker_requests", null);
    expect(server.limits).toEqual({ rows_written: 800 });
  });

  it("comes back with all others when the shared limits were chosen and undone", async () => {
    const server = { limits: { worker_requests: 5, rows_written: 700 } as Record<string, number> };
    const choice = await open(server);
    one(choice.out, "Pick").props.onChange("shared");
    await settle();
    expect(server.limits).toEqual({});
    await undo();
    expect(server.limits).toEqual({ worker_requests: 5, rows_written: 700 });
  });
});

describe("a secret key whose answer never came", () => {
  it("is the same one on the next press, with the name and the kind that the server kept", async () => {
    const { newKey } = await (import.meta.glob<Record<string, any>>("../src/make-key.tsx")["../src/make-key.tsx"]!());
    let lost = true;
    answer = () => (lost ? Response.json({ error: "internal", message: "It broke." }, { status: 500 }) : { name: "live server", kind: "send", prefix: "p" });
    await expect(newKey("/api/apps/a2", "live server", "send")).rejects.toMatchObject({ code: "internal" });
    lost = false;
    const made = await newKey("/api/apps/a2", "laptop", "full"); // The form changed since.
    expect([made.name, made.kind]).toEqual(["live server", "send"]);
    expect(calls.map(({ body }) => body.hash)).toEqual([calls[0]!.body.hash, calls[0]!.body.hash]);
    await newKey("/api/apps/a2", "laptop", "full"); // The next one is new.
    expect(calls[2]!.body.hash).not.toBe(calls[0]!.body.hash);
  });
});

describe("a webhook", () => {
  const hook = { id: "h1", url: "https://old.example/hook", events: ["goal.done"], off: null as string | null, failing: null, created: "2026-12-01T00:00:00Z" };
  const open = async (server: { hook: typeof hook }) => {
    const { Webhooks } = await page("webhooks");
    answer = ({ method, body }) => (method === "POST" && (server.hook = { ...server.hook, ...body, off: body.off ? "2026-12-25T00:00:00Z" : null }), { webhooks: [server.hook], messages: [] });
    const view = show<any>(() => Webhooks({}));
    await settle();
    return view;
  };

  it("stays on when somebody turned it on while its address was being changed", async () => {
    const server = { hook: { ...hook, off: "2026-12-20T00:00:00Z" as string | null } };
    const view = await open(server);
    one(loaded(view.out), "Hook").props.onAsk("change");
    await settle();
    server.hook = { ...server.hook, off: null };
    one(view.out, "HookFields").props.onEvents(["goal.done", "level.up"]);
    await settle();
    one(view.out, "Ask").props.onYes();
    await settle();
    expect(server.hook).toMatchObject({ url: hook.url, events: ["goal.done", "level.up"], off: null });
  });

  it("keeps its newer address through the switch and its Undo", async () => {
    const server = { hook: { ...hook } };
    const view = await open(server);
    const line = inside(one(loaded(view.out), "Hook"));
    server.hook = { ...hook, url: "https://new.example/hook" };
    one(line.out, "Switch").props.onChange(false);
    await settle();
    expect(server.hook).toMatchObject({ url: "https://new.example/hook", off: expect.any(String) });
    server.hook = { ...server.hook, url: "https://newer.example/hook", events: ["level.up"] };
    tell.mock.calls.at(-1)![1]!.run();
    await settle();
    expect(server.hook).toMatchObject({ url: "https://newer.example/hook", events: ["level.up"], off: null });
  });
});

describe("the webhook that judges the moves of matches", () => {
  const hook = { id: "h1", url: "https://rules.example/moves", events: ["room.move"], off: false, failing_since: null };
  const open = async (webhooks: object[], refused?: object) => {
    const { Webhooks } = await page("webhooks");
    answer = ({ method }) => (method === "POST" && refused ? Response.json(refused, { status: 409 }) : { webhooks, messages: [] });
    const view = show<any>(() => Webhooks({}));
    await settle();
    return view;
  };
  const judge = async (more: object) => {
    const line = inside(one(loaded((await open([{ ...hook, rules_fault: null, ...more }])).out), "Hook"));
    return inside(one(line.out, "Judge")).out;
  };
  const FAULT = { at: "2026-12-27T10:00:00.000Z", status: 200 };
  const has = (tree: unknown, name: string) => all(tree, ({ type }) => type?.name === name).length > 0;

  it("says of a webhook that only matches call that the list shows its tests only", async () => {
    const says = async (events: string[]) => {
      const line = inside(one(loaded((await open([{ ...hook, events, rules_fault: null }])).out), "Hook"));
      return all(line.out, ({ type }) => type?.name === "State" || type === "p").map((found: any) => words(found.props.children)).join(" | ");
    };
    for (const events of [["room.move"], ["room.result"], ["room.move", "room.result"]]) {
      const page = await says(events);
      expect(page, events.join()).toContain("On, not tracked here");
      expect(page, events.join()).not.toContain("Send a test to see");
    }
    const queued = await says(["room.result", "goal.done"]);
    expect(queued).toContain("Nothing sent lately");
    expect(queued).not.toContain("not tracked");
  });

  it("shows the last answer that failed, with what was wrong and what to do", async () => {
    expect(has(await judge({}), "State")).toBe(false);
    for (const [because, status, says] of [
      ["no_answer", null, "5 seconds, or 10 in a match over days"],
      ["status", 204, "Your server answered 204. Answer with status 200."],
      ["status", 500, "Look for the error in your server's log."],
      ["too_large", 200, "larger than 128 KB"],
      ["not_json", 200, "wasn't a JSON object"],
      ["turn.n", 200, "never goes down"],
      ["turn.seats.0", 200, "The field turn.seats.0 didn't fit. Give the seats"],
      ["turn.seconds", 200, "from 1 to 1,209,600"],
      ["turn", 200, "needs the turn that comes next"],
      ["state", 200, "larger than 32 KB"],
      ["views", 200, "Send one for each player"],
      ["view", 200, "larger than 8 KB"],
      ["result.0.place", 200, "Name every seat once"],
      ["no", 200, "Only a move can be refused"],
      ["void", 200, "counts for no one"],
    ] as const) {
      const tree = await judge({ rules_fault: { ...FAULT, because, status } });
      expect(words(tree), because).toContain(says);
      expect([one(tree, "State").props.is, one(tree, "When").props.time]).toEqual(["warn", FAULT.at]);
    }
    expect(words(await judge({ off: true }))).toContain("60 seconds later, or 3 days later");
  });

  it("is only one: the form says which, and the refusal stands by the events and not by the address", async () => {
    const other = { ...hook, id: "h2", url: "https://game.example/in", events: ["goal.done"] };
    const view = await open([hook, other], { error: "one_rules_webhook", message: "From the server, with `room.move`." });
    const line = inside(one(loaded(view.out), "Hook"));
    expect(words(line.out)).not.toContain("Told when"); // It is asked, and told of nothing.
    const box = (tree: unknown) => one(tree, "Check", ({ label }) => label === "Judge the moves of a match").props;
    const add = inside(one(loaded(view.out), "NewHook"));
    expect(box(inside(one(add.out, "HookFields")).out)).toMatchObject({ disabled: true, about: expect.stringContaining("rules.example does this already") });
    one(loaded(view.out), "Hook").props.onAsk("change");
    await settle();
    expect(box(inside(one(view.out, "HookFields")).out)).toMatchObject({ disabled: false, checked: true }); // Its own can be taken away.
    one(view.out, "Ask").props.onYes();
    await settle();
    expect(one(view.out, "Ask").props.problem.message).toContain("Take “Judge the moves of a match” from that one first.");
    // Somebody else gave it to another webhook while this form was open.
    one(add.out, "HookFields").props.onUrl("https://third.example/in");
    one(add.out, "HookFields").props.onEvents(["room.move"]);
    await settle();
    one(add.out, "form").props.onSubmit({ preventDefault() {} });
    await settle();
    expect([one(add.out, "HookFields").props.wrong, words(one(add.out, "Wrong"))]).toEqual([undefined, expect.stringContaining("Another webhook judges the moves already")]);
  });

  it("forgets the refusal of the address as soon as the person types again", async () => {
    const view = await open([], { error: "bad_url", message: "Give an https address." });
    const add = inside(one(loaded(view.out), "NewHook"));
    const fields = () => one(add.out, "HookFields").props;
    const press = async () => {
      fields().onUrl("http://old.example/in");
      fields().onEvents(["goal.done"]);
      await settle();
      one(add.out, "form").props.onSubmit({ preventDefault() {} });
      await settle();
    };
    await press();
    expect(fields().wrong).toBe("Give an https address.");
    fields().onUrl("https://new.example/in");
    await settle();
    expect(fields().wrong).toBeUndefined();
    await press();
    fields().onEvents(["level.up"]);
    await settle();
    expect(fields().wrong).toBeUndefined();
  });
});

describe("the audit of one person", () => {
  it("keeps the person when another filter changes, and says that it shows one", async () => {
    const { Audit } = await page("ops/system");
    query = "person=u_7";
    answer = () => ({ lines: [], next: null });
    const filter = inside(one(show<any>(() => Audit()).out, "Filter"));
    expect(one(filter.out, "Id").props.children).toBe("u_7");
    one(filter.out, "Pick").props.onChange("agent");
    expect(setQuery).toHaveBeenLastCalledWith({ person: "u_7", by: "agent" });
    press(filter.out, "Show all");
    expect(setQuery).toHaveBeenLastCalledWith({});
  });
});

describe("the days for guests", () => {
  it("follow a new number without a new form", async () => {
    const { Settings } = await page("settings");
    answer = () => ({ names: null, checks: {}, guest_days: 90 });
    path = "/app/a1/settings/names";
    const view = show<any>(() => Settings());
    await settle();
    const guests = one(loaded(viewOf(view.out, "names")), "GuestDays");
    expect(guests.key).toBeNull();
    let now = 90;
    const form = inside(guests, () => ({ now }));
    now = 30;
    form.draw();
    await settle();
    expect(one(form.out, "Num").props.value).toBe("30");
  });
});

describe("the form of a new board", () => {
  it("keeps the page with a link when another kind is chosen", async () => {
    const { EditBoard } = await page("boards");
    answer = () => ({ boards: [{ reads: "" }] });
    const form = inside(EditBoard());
    const tick = (label: string) => all(form.out, ({ type, props }) => type?.name === "Check" && props.label === label)[0]!.props;
    tick("Public").onChange(true);
    await settle();
    tick("A page with a link").onChange(true);
    await settle();
    all(form.out, ({ type, props }) => type?.name === "Pick" && props.options.some(({ value }: { value: string }) => value === "daily"))[0]!.props.onChange("daily");
    await settle();
    expect([tick("Public").checked, tick("A page with a link").checked]).toEqual([true, true]);
  });
});

describe("a board for the last 24 hours or 7 days", () => {
  const hot = { key: "hot", title: "Hot right now", mode: "best", order: "high", period: "last_24_hours", opens_before: 0, closes_after: 0, ties: "shared", shown: { as: "number", decimals: 0, unit: null }, prizes: [], locked: false, reads: "" };
  const labels = (tree: unknown, name: string) => all(tree, ({ type }) => type?.name === name).map(({ props }) => props.label ?? props.title);
  const pick = (tree: unknown, label: string) => one(tree, "Pick", (props) => props.label === label).props;
  const modes = (tree: unknown) => pick(tree, "Which result of a player stays").options.map(({ value }: { value: string }) => value);

  it("has a form that offers only what works there, and saves nothing else", async () => {
    const { EditBoard } = await page("boards");
    app.boards = [{ ...hot, mode: "first", period: "day", opens_before: 60, closes_after: 60, one_period: true, prizes: [{ to: 1, currency: "coins", amount: 5 }] }];
    params = { board: "hot" };
    answer = () => ({ currencies: [], boards: [{ reads: "" }] });
    const form = inside(EditBoard());
    expect(modes(form.out)).toEqual(["best", "first", "latest", "total"]);
    for (const period of ["last_24_hours", "last_7_days"]) {
      pick(form.out, "What time the list covers").onChange(period);
      await settle();
      expect(modes(form.out)).toEqual(["best", "total"]);
      const shown = ["Hours", "Check", "PrizeFields", "BoardSteam"].flatMap((name) => (all(form.out, ({ type }) => type?.name === name).length ? [name, ...labels(form.out, name)] : []));
      for (const gone of ["Hours", "One entry for each player on the whole board", "Rank teams too", "PrizeFields", "BoardSteam"]) expect(shown).not.toContain(gone);
      expect(one(form.out, "Trial").props.next).toBeUndefined();
      calls = [];
      one(form.out, "form").props.onSubmit({ preventDefault: () => {} });
      await settle();
      expect(calls.find(({ body }) => body?.check === false)!.body.boards[0]).toMatchObject({ period, mode: "best", one_period: false, opens_before: 0, closes_after: 0, teams: false, prizes: [], steam: null });
    }
    // A total stays a total, and a board for each day has it all back.
    pick(form.out, "Which result of a player stays").onChange("total");
    await settle();
    pick(form.out, "What time the list covers").onChange("last_24_hours");
    await settle();
    expect(pick(form.out, "Which result of a player stays").value).toBe("total");
    pick(form.out, "What time the list covers").onChange("day");
    await settle();
    expect(modes(form.out)).toHaveLength(4);
    expect(labels(form.out, "Check")).toContain("Rank teams too");
    expect(one(form.out, "Trial").props.next).toBe("day");
  });

  it("asks what time the list covers, with answers that fit, and says that a worse score waits for its turn", async () => {
    const { EditBoard } = await page("boards");
    app.boards = [hot];
    params = { board: "hot" };
    answer = () => ({ currencies: [], boards: [{ reads: "" }] });
    const form = inside(EditBoard());
    const time = pick(form.out, "What time the list covers");
    expect(time.options.map(({ label }: { label: string }) => label)).toEqual(["All time", "Each day", "Each week", "Each month", "Each season", "Fixed dates", "Last 24 hours", "Last 7 days"]);
    expect(time.hint).toBe("Old scores leave as time passes. The board keeps the best score or the total.");
    const trial = () => words(show<any>(() => one(form.out, "Trial").type(one(form.out, "Trial").props)).out);
    expect(trial()).toMatch(/It is worse, so it waits behind the \d+\./);
    time.onChange("day");
    await settle();
    expect(trial()).toContain("It is worse, so it changes nothing.");
  });

  it("says on an empty list who fills it: the server's yes, the game or the server", async () => {
    const { BoardPage } = await page("boards");
    params = { board: "hot" };
    answer = () => ({ list: [], of: 0, next: null });
    const says = async (more: object) => {
      app.boards = [{ ...hot, ...more }];
      const places = inside(one(show(() => BoardPage()).out, "Places"));
      await settle();
      return words(loaded(places.out));
    };
    expect(await says({ unchecked: true, proof: true })).toContain("The list fills when your server says yes to a score that your game sent.");
    expect(await says({ unchecked: true })).toContain("The list fills as your game sends scores with a public key.");
    expect(await says({})).toContain("The list fills as your server sends results.");
  });

  it("offers no call on an empty board that a ladder fills, and leads to the ladder", async () => {
    const { BoardPage } = await page("boards");
    params = { board: "hot" };
    app.boards = [{ ...hot, period: "all", mode: "latest" }];
    answer = ({ url }) => (url.endsWith("/setup") ? { ladders: [{ key: "duel", title: "Duel", board: "hot" }] } : { list: [], of: 0, next: null });
    const view = show(() => BoardPage());
    await settle();
    expect(all(view.out, ({ props }) => props.to === "/app/a1/rooms/+ladders#ladder-duel")).toHaveLength(1);
    const places = inside(one(view.out, "Places"));
    await settle();
    expect(words(loaded(places.out))).toContain("match of the ladder Duel");
    expect(all(loaded(places.out), ({ type }) => type?.name === "Sample")).toEqual([]);
  });

  it("says on the share page that a board can have a link, and offers the setting only to who may turn it on", async () => {
    const { Share } = await page("share");
    params = { board: "hot" };
    app.boards = [{ ...hot, public: true, page: false }];
    answer = () => ({ keys: [] });
    const to = () => all(show(() => Share()).out, ({ type }) => type?.name === "Go").map(({ props }) => props.to);
    expect(to()).toContain("/app/a1/boards/hot/edit");
    app.may.manage = false;
    expect(to()).not.toContain("/app/a1/boards/hot/edit");
  });

  it("shows from when scores are on the list, and no day to pick", async () => {
    const { BoardPage } = await page("boards");
    params = { board: "hot" };
    app.boards = [hot];
    answer = () => ({ list: [], of: 0, next: null, since: "2026-12-25T11:00:00.000Z" });
    const places = inside(one(BoardPage(), "Places"));
    await settle();
    expect(new URL(calls.find(({ url }) => url.includes("/top?"))!.url, "https://x.test").searchParams.has("period")).toBe(false);
    const { side } = one(places.out, "Perch").props;
    expect(words(side)).toBe("Last 24 hours since Dec 25, 11:00 UTC");
    expect(all(side, ({ type }) => type?.name === "Button")).toEqual([]);
    expect(all(places.out, ({ type }) => type?.name === "Past")).toEqual([]);
    expect(one(loaded(places.out), "Empty").props.title).toBe("Nobody in the last 24 hours");
  });

  it("says that the list of a closed one becomes empty", async () => {
    const { BoardPage } = await page("boards");
    params = { board: "hot" };
    const says = (period: string) => ((app.boards = [{ ...hot, period, archived: true }]), words(show(() => BoardPage()).out));
    expect(says("last_7_days")).toContain("so its list becomes empty as time passes");
    expect(says("all")).toContain("and its list can still be read");
  });
});

describe("unusual scores", () => {
  const board = { key: "arcade", title: "Arcade", mode: "best", order: "high", period: "day", opens_before: 0, closes_after: 0, ties: "shared", shown: { as: "number", decimals: 0, unit: null }, prizes: [], locked: true, reads: "" };
  const line = { player: "p-1", handle: "h1", label: "Calm Wren 12", score: 9000, place: 1, period: "2026-12-25", times: 7.4, at: "2026-12-25T10:00:00.000Z" };
  const read = "/api/apps/a1/boards/arcade/unusual";
  const listed = async (list: object[]) => {
    const { UnusualScores } = await page("unusual");
    answer = ({ url }) => (url === read ? { board: "arcade", list } : url.endsWith("/fine") ? { fine: true } : {});
    const counts: number[] = [];
    const view = show<any>(() => UnusualScores({ board, named: () => "25 December", onCount: (count: number) => counts.push(count) }));
    await settle();
    return { view, counts, shown: () => loaded(view.out) };
  };
  const sent = () => calls.filter(({ method }) => method === "POST").map(({ url, body }) => [url.replace("/api/apps/a1", ""), body]);

  it("has a switch in the form that starts at 4, and saves no number that the server refuses", async () => {
    const { EditBoard } = await page("boards");
    app.boards = [board];
    params = { board: "arcade" };
    answer = () => ({ boards: [{ reads: "" }] });
    const form = inside(EditBoard());
    const tick = () => one(form.out, "Check", ({ label }) => label === "Mark unusual scores").props;
    const number = () => all(form.out, ({ type, props }) => type?.name === "Num" && props.label.startsWith("How many times further"))[0]?.props as Element["props"];
    const stops = () => one(form.out, "SaveRow").props.disabled;
    const saved = async () => {
      calls = [];
      one(form.out, "form").props.onSubmit({ preventDefault: () => {} });
      await settle();
      return calls.find(({ body }) => body?.check === false)?.body.boards[0].unusual;
    };
    expect([tick().checked, number(), await saved()]).toEqual([false, undefined, null]);
    tick().onChange(true);
    await settle();
    expect([number().value, await saved()]).toEqual(["4", 4]);
    for (const [text, wrong] of [["", true], ["1", true], ["21", true], ["2", false], ["20", false]] as const) {
      number().onChange(text);
      await settle();
      expect([text, tick().checked, stops(), await saved()]).toEqual([text, true, wrong, wrong ? undefined : Number(text)]);
    }
    tick().onChange(false);
    await settle();
    expect(await saved()).toBeNull();
  });

  it("cannot go on in an app for children, and says why", async () => {
    const { EditBoard } = await page("boards");
    app.for_children = true;
    app.boards = [board];
    params = { board: "arcade" };
    answer = () => ({ boards: [{ reads: "" }] });
    const form = inside(EditBoard());
    expect(one(form.out, "Check", ({ label }) => label === "Mark unusual scores").props.disabled).toBe(true);
    expect(words(form.out)).toContain("This app is made for children, so marks on unusual scores stay off.");
  });

  it("stands on the page of a board only while the setting is on", async () => {
    const { BoardPage } = await page("boards");
    params = { board: "arcade" };
    const has = (unusual: number | null) => ((app.boards = [{ ...board, unusual }]), all(show(() => BoardPage()).out, ({ type }) => type?.name === "UnusualScores").length);
    expect([has(null), has(4)]).toEqual([0, 1]);
  });

  it("says how many marks wait beside the link to them", async () => {
    expect([(await listed([])).counts.at(-1), (await listed([line, { ...line, player: "p-2" }])).counts.at(-1)]).toEqual([0, 2]);
    const { BoardPage } = await page("boards");
    params = { board: "arcade" };
    app.boards = [{ ...board, unusual: 4 }];
    const view = show(() => BoardPage());
    const tell = one(view.out, "UnusualScores").props.onCount;
    const beside = () => one(view.out, "ViewLinks").props.of.unusual;
    expect(beside()).toBeUndefined();
    tell(2);
    await settle();
    expect(beside()).toBe(2);
  });

  it("says how far out a score is, and that nothing was refused", async () => {
    const { view, shown } = await listed([line, { ...line, player: "p-2", hidden: "public" }]);
    expect(words(shown())).toMatch(/9,000 in 1st place, 25 December7\.4 times further out than usual/);
    expect(words(shown())).toContain("hidden from the public");
    expect(words(view.out)).toContain("A marked score counts like any other");
    expect(words(view.out)).toContain("only your studio sees this list.");
  });

  it("says one line when there is none", async () => {
    const { shown } = await listed([]);
    expect(words(shown())).toContain("No score stands out now.");
  });

  it("takes a mark away with one press, and reads the list again", async () => {
    const { shown } = await listed([line]);
    press(shown(), "It is fine");
    await settle();
    expect(sent()).toEqual([["/boards/arcade/unusual/fine", { player: "p-1", period: "2026-12-25" }]]);
    expect(calls.filter(({ url }) => url === read)).toHaveLength(2);
    expect(tell).toHaveBeenLastCalledWith("The mark is gone, and the score stays.");
  });

  it("asks before it removes a score or hides a player, and Undo puts back what was", async () => {
    const { view, shown } = await listed([{ ...line, period: null, hidden: "public", hidden_by_you: "public" }]);
    press(shown(), "Remove the score");
    await settle();
    expect(sent()).toEqual([]);
    one(view.out, "Ask").props.onYes();
    await settle();
    expect(sent()).toEqual([["/players/remove-entry", { player: "p-1", board: "arcade" }]]);
    expect(all(view.out, ({ type }) => type?.name === "Ask")).toHaveLength(0);

    calls = [];
    press(shown(), "Hide the player");
    await settle();
    expect(sent()).toEqual([]);
    const ask = one(view.out, "Ask");
    expect(one(ask, "Pick").props.options.map(({ value }: { value: string }) => value)).toEqual(["public", "everyone"]);
    ask.props.onYes();
    await settle();
    tell.mock.calls.at(-1)![1]!.run();
    await settle();
    expect(sent()).toEqual([["/players/hidden", { player: "p-1", from: "everyone" }], ["/players/hidden", { player: "p-1", from: "public" }]]);
  });

  it("does not take a player's own wish to be hidden for the developer's", async () => {
    const { view, shown } = await listed([{ ...line, hidden: "public" }]);
    press(shown(), "Hide the player");
    await settle();
    const ask = one(view.out, "Ask");
    expect([one(ask, "Pick").props.value, ask.props.disabled]).toEqual(["public", false]);
    ask.props.onYes();
    await settle();
    tell.mock.calls.at(-1)![1]!.run();
    await settle();
    expect(sent().map(([, { from }]) => from)).toEqual(["public", "nobody"]);
  });

  it("shows a viewer the list without a button, and who can decide", async () => {
    app.may = { boards: false, manage: false, clear: false, messages: false };
    const { view, shown } = await listed([line]);
    expect(words(shown())).toContain("p-1");
    expect(all(shown(), ({ type }) => type?.name === "Button")).toHaveLength(0);
    expect(words(view.out)).toContain("An owner or an admin of Night Owl can decide.");
  });
});

describe("old lists of a board", () => {
  const board = { key: "arcade", title: "Arcade", mode: "best", order: "high", period: "day", opens_before: 0, closes_after: 0, ties: "shared", shown: { as: "number", decimals: 0, unit: null }, prizes: [], locked: true, reads: "" };
  const form = async (more: object = {}) => {
    const { EditBoard } = await page("boards");
    app.boards = [{ ...board, ...more }];
    params = { board: "arcade" };
    answer = () => ({ boards: [{ reads: "" }] });
    const view = inside(EditBoard());
    const asks = () => all(view.out, ({ type }) => type?.name === "Ask")[0]?.props as Element["props"];
    const saved = () => calls.find(({ body }) => body?.check === false)?.body.boards[0].keep_periods;
    const send = async () => {
      calls = [];
      one(view.out, "form").props.onSubmit({ preventDefault: () => {} });
      await settle();
      return saved();
    };
    const tick = () => all(view.out, ({ type, props }) => type?.name === "Check" && props.label === "Delete old days")[0]?.props as Element["props"];
    const number = () => all(view.out, ({ type, props }) => type?.name === "Num" && props.label === "How many past days to keep")[0]?.props as Element["props"];
    return { view, asks, saved, send, tick, number };
  };

  it("are kept until the person sets a number, and a smaller one is saved only after a clear question", async () => {
    const { view, asks, saved, send, tick, number } = await form();
    expect([tick().checked, number(), await send(), asks()]).toEqual([false, undefined, null, undefined]);
    tick().onChange(true);
    await settle();
    expect([number().value, await send()]).toEqual(["30", undefined]); // Nothing is saved yet.
    expect([asks().title, asks().yes, asks().calm]).toEqual(["Delete old days for good?", "Save and delete", undefined]);
    expect(words(asks().children)).toContain("Only the last 30 days and the current one are kept. All older results on this board are deleted, with their team scores.");
    expect(words(asks().children)).toContain("you cannot undo it");
    asks().onNo();
    await settle();
    expect([asks(), saved()]).toEqual([undefined, undefined]);
    await send();
    asks().onYes();
    await settle();
    expect(saved()).toBe(30);
    for (const text of ["", "0", "1001"]) {
      number().onChange(text);
      await settle();
      expect([one(view.out, "SaveRow").props.disabled, await send()]).toEqual([true, undefined]);
    }
  });

  it("ask nothing for a higher number or none, and again when a closed board opens", async () => {
    const { asks, send, tick, number } = await form({ keep_periods: 10 });
    number().onChange("11");
    await settle();
    expect([await send(), asks()]).toEqual([11, undefined]);
    number().onChange("9");
    await settle();
    expect([await send(), asks().title]).toEqual([undefined, "Delete old days for good?"]);
    tick().onChange(false);
    await settle();
    expect(await send()).toBeNull();
    const closed = await form({ keep_periods: 10, archived: true });
    expect([await closed.send(), closed.asks()]).toEqual([10, undefined]);
    one(closed.view.out, "Check", ({ label }) => label === "Archived").props.onChange(false);
    await settle();
    expect([await closed.send(), !!closed.asks()]).toEqual([undefined, true]);
  });

  it("have no switch where nothing starts again, and only an owner or an admin can use it", async () => {
    for (const more of [{ period: "all" }, { period: "once" }, { period: "last_7_days" }, { one_period: true }]) expect((await form(more)).tick(), JSON.stringify(more)).toBeUndefined();
    app.may.manage = false;
    const { tick, number } = await form({ keep_periods: 10 });
    expect([tick().disabled, number().disabled, tick().about]).toEqual([true, true, expect.stringContaining("Only an owner or an admin can change it.")]);
  });
});

describe("the two checks for scores that a game sends", () => {
  const board = { key: "arcade", title: "Arcade", mode: "best", order: "high", period: "all", ties: "shared", unchecked: true, run_code: true, most: 9000, least_seconds: 20, signed: false, proof: false, shown: { as: "number", decimals: 0, unit: null }, prizes: [], locked: true, reads: "" };
  const tick = (tree: unknown, label: string) => all(tree, ({ type, props }) => type?.name === "Check" && props.label === label)[0]?.props as Element["props"];
  const form = async (more: object = {}) => {
    const { EditBoard } = await page("boards");
    app.boards = [{ ...board, ...more }];
    params = { board: "arcade" };
    answer = () => ({ boards: [{ reads: "" }] });
    const form = inside(EditBoard());
    const saved = async () => {
      calls = [];
      one(form.out, "form").props.onSubmit({ preventDefault: () => {} });
      await settle();
      const { signed, proof } = calls.find(({ body }) => body?.check === false)!.body.boards[0];
      return { signed, proof };
    };
    return { form, saved };
  };
  const [SIGNED, WAITS] = ["Scores need a signature", "Scores wait for your server"];

  it("are switches of a board that has results, off by default, and are saved", async () => {
    const { form: view, saved } = await form();
    expect([tick(view.out, SIGNED).checked, tick(view.out, WAITS).checked, await saved()]).toEqual([false, false, { signed: false, proof: false }]);
    expect(tick(view.out, WAITS).about).toContain("after 7 days");
    tick(view.out, SIGNED).onChange(true);
    tick(view.out, WAITS).onChange(true);
    await settle();
    expect(words(view.out)).toContain("a build that doesn't can't send scores here any more");
    expect(words(view.out)).toContain("The signing key is under “Keys and webhooks”.");
    expect(all(view.out, ({ props }) => String(props.to).includes("/keys"))).toEqual([]); // A link would throw away what is typed.
    expect(one(view.out, "Need", ({ of }) => of === "score_proofs")).toBeTruthy();
    expect(await saved()).toEqual({ signed: true, proof: true });
  });

  it("go off with a board that only the server writes to, which has no such switch", async () => {
    const { form: view, saved } = await form({ locked: false, signed: true, proof: true });
    tick(view.out, "The game sends the scores itself").onChange(false);
    await settle();
    expect([tick(view.out, SIGNED), tick(view.out, WAITS)]).toEqual([undefined, undefined]);
    expect(await saved()).toEqual({ signed: false, proof: false });
  });

  it("offer no waiting in an app for children, and let it be turned off there", async () => {
    app.for_children = true;
    const off = await form();
    expect([tick(off.form.out, SIGNED).disabled, tick(off.form.out, WAITS).disabled]).toEqual([undefined, true]);
    expect(words(off.form.out)).toContain("This app is made for children");
    expect(tick((await form({ proof: true })).form.out, WAITS).disabled).toBe(false);
  });
});

describe("how long an inactive guest stays", () => {
  it("is never longer than the time of an inactive player", async () => {
    const { PrivacyPart } = await page("privacy");
    const days = (guest_days: number, quiet_days: number) => {
      const part = show<any>(() => PrivacyPart({ setup: { guest_days, quiet_days, feedback_days: 180, ledger_days: 30, log_days: 30, creations: null }, reload: async () => {} }));
      const times = inside(one(part.out, "Times"));
      return words(one(times.out, "div", ({ children }) => words(children).startsWith("Inactive guests")).props.children);
    };
    expect(days(90, 730)).toContain("90 days");
    expect(days(90, 30)).toContain("30 days");
  });
});

describe("what is left from before an app was made for children", () => {
  it("names the waiting scores beside the messages and saves, and when they go", async () => {
    const { PrivacyPart } = await page("privacy");
    app.for_children = true;
    const said = async (left: object) => {
      answer = ({ url }) => (url.endsWith("/profile") ? { profile: null, left } : { google: [], apple: [], play_games: [], steam: [] });
      const part = show<any>(() => PrivacyPart({ setup: {}, reload: async () => {} }));
      await settle();
      const view = inside(one(part.out, "ForChildren"));
      await settle();
      return words(view.out);
    };
    expect(await said({ messages: 2, saves: 1, proofs: 3 })).toContain("From before, 2 messages, 1 game save and 3 waiting scores of players are still here.");
    const alone = await said({ messages: 0, saves: 0, proofs: 1 });
    expect(alone).toContain("From before, 1 waiting score of players are still here. Waiting scores go when they are answered, or after 7 days.");
    expect(alone).not.toContain("Delete");
  });
});

describe("scores that wait for the developer's server", () => {
  const board = { key: "arcade", title: "Arcade", mode: "best", order: "high", period: "day", opens_before: 0, closes_after: 0, unchecked: true, proof: true, shown: { as: "number", decimals: 0, unit: null }, prizes: [], reads: "" };
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const line = { id: "AAAAAAAAAAAAAAAA", player: "p-1", handle: "h1", label: "Calm Wren 12", score: 1200, period: "2026-12-25", bytes: 812, at: at(-24), ends: at(144) };
  const read = "/api/apps/a1/boards/arcade/waiting";
  const open = async (list: object[], { of = list.length, said = { result: "counted" } as unknown, ...more }: { of?: number; said?: unknown; [setting: string]: unknown } = {}) => {
    const { WaitingScores } = await page("waiting");
    answer = ({ url }) => (url === read ? { board: "arcade", of, list } : said);
    const counts: object[] = [];
    const onMark = vi.fn();
    const view = show<any>(() => WaitingScores({ board: { ...board, ...more }, named: () => "25 December", onCount: (waits: object) => counts.push(waits), onMark }));
    await settle();
    return { view, counts, onMark, shown: () => loaded(view.out) };
  };
  const sent = () => calls.filter(({ method }) => method === "POST").map(({ url, body }) => [url.replace("/api/apps/a1", ""), body]);

  it("shows who, how many, how large and until when, and warns in the last day", async () => {
    const { shown, counts } = await open([line, { ...line, id: "BBBBBBBBBBBBBBBB" }], { of: 140 });
    expect(words(shown())).toContain("140 scores wait. These are the oldest 2.");
    expect(words(shown())).toMatch(/p-11,200 for 25 Decembersent  · deleted  · recording of 812 bytes/);
    expect(words(shown())).not.toContain("within a day");
    expect(counts.at(-1)).toEqual({ of: 140, soon: false });
    const late = await open([{ ...line, ends: at(20) }]);
    expect(words(late.shown())).toContain("The oldest one is deleted within a day.");
    expect(late.counts.at(-1)).toEqual({ of: 1, soon: true });
    app.ahead = 6 * 86_400_000; // The clock of a test app counts too.
    expect((await open([line])).counts.at(-1)).toEqual({ of: 1, soon: true });
  });

  it("counts a score with one press, says what came of it, and reads the list again", async () => {
    for (const [said, says] of [[{ result: "counted" }, "The score counts now."], [{ result: "counted", unusual: true }, "The score counts now. It got a mark as unusual."], [{ result: "kept" }, "The board stays as it is. The player has a better score there, or this one is too old for it."], [{ result: "refused", reason: "total_too_large" }, "The score did not count, because the total would be too large."]] as const) {
      calls = [];
      const { shown, onMark } = await open([line], { said });
      press(shown(), "It counts");
      await settle();
      expect(sent()).toEqual([["/waiting", { id: line.id, ok: true }]]);
      expect(calls.filter(({ url }) => url === read)).toHaveLength(2);
      expect(tell).toHaveBeenLastCalledWith(says);
      expect(onMark).toHaveBeenCalledTimes("unusual" in said ? 1 : 0);
    }
  });

  it("asks before it refuses one, because that is final", async () => {
    const { view, shown } = await open([line], { said: { result: "refused" } });
    press(shown(), "Refuse");
    await settle();
    expect(sent()).toEqual([]);
    one(view.out, "Ask").props.onYes();
    await settle();
    expect(sent()).toEqual([["/waiting", { id: line.id, ok: false }]]);
    expect(tell).toHaveBeenLastCalledWith("The score is refused.");
    expect(all(view.out, ({ type }) => type?.name === "Ask")).toHaveLength(0);
  });

  it("goes on when the server answered first, and keeps the line after another refusal", async () => {
    const refuse = (error: string, status: number) => () => Response.json({ error, message: error }, { status });
    const first = await open([line]);
    answer = ({ url }) => (url === read ? { board: "arcade", of: 0, list: [] } : refuse("no_proof", 404)());
    press(first.shown(), "It counts");
    await settle();
    expect(words(first.shown())).toContain("No score waits now.");
    expect(tell).toHaveBeenLastCalledWith("This score was answered before, or its time was over.");

    tell.mockClear();
    const second = await open([line]);
    answer = ({ url }) => (url === read ? { board: "arcade", of: 1, list: [line] } : refuse("player_restricted", 409)());
    press(second.shown(), "It counts");
    await settle();
    expect(words(one(second.view.out, "Wrong"))).toBe("player_restricted");
    expect(tell).not.toHaveBeenCalled();
  });

  it("shows a viewer the list without a button, and who can answer", async () => {
    app.may = { boards: false, manage: false, clear: false, messages: false };
    const { view, shown } = await open([line]);
    expect(all(shown(), ({ type }) => type?.name === "Button")).toHaveLength(0);
    expect(words(view.out)).toContain("If it was down, an owner or an admin of Night Owl can answer here.");
    expect(words(view.out)).not.toContain("you can answer");
    app.may = { boards: true, manage: true, clear: true, messages: true };
    expect(words((await open([line])).view.out)).toContain("If it was down, you can answer here.");
    app.status = "suspended"; // Nobody can.
    expect(words((await open([line])).view.out)).not.toContain("can answer here");
  });

  it("takes the keyboard to the next line after each answer, to the last one at the end, and to the heading when none is left", async () => {
    const four = ["A", "B", "C", "D"].map((letter) => ({ ...line, id: letter.repeat(16), player: `p-${letter}` }));
    let list: object[] = four;
    const { view, shown } = await open(four);
    answer = ({ url, body }) => (url === read ? { board: "arcade", of: list.length, list } : ((list = list.filter((one: any) => one.id !== body.id)), { result: "counted" }));
    const { on, off, heading, lines } = desk("waiting");
    /** Says it, with what the browser has once the list is drawn again: a line less, and no button that has the keyboard. After a dialog, `Ask` gave it to #work. */
    const after = async (say: () => void, left: "body" | "work") => {
      lines(one(shown(), "ul").props.ref, list.length - 1);
      off(left);
      say();
      await vi.waitFor(() => expect(on()).not.toBe(left));
      return on();
    };
    const row = (tree: unknown, at: number, label: string) => all(tree, ({ type, props }) => type?.name === "Button" && words(props.children).startsWith(label))[at]!.props;
    expect(await after(() => row(shown(), 1, "It counts").onClick(), "body")).toBe("button 1"); // C, and not A.
    row(shown(), 0, "Refuse").onClick();
    await settle();
    expect(await after(() => one(view.out, "Ask").props.onYes(), "work")).toBe("button 0"); // Also after a no.
    expect(await after(() => row(shown(), 1, "It counts").onClick(), "body")).toBe("button 0"); // The last line went.
    expect(await after(() => row(shown(), 0, "It counts").onClick(), "body")).toBe(heading);
  });

  it("stays while scores are left after the setting went off, and then goes", async () => {
    expect((await open([line], { proof: false })).view.out).not.toBeNull();
    expect((await open([], { proof: false })).view.out).toBeNull();
    expect((await open([])).view.out).not.toBeNull();
  });

  it("is on the page of an open board that the game writes to, with its count at the top", async () => {
    const { BoardPage } = await page("boards");
    params = { board: "arcade" };
    const on = (more: object) => ((app.boards = [{ ...board, ...more }]), show(() => BoardPage()));
    const has = (more: object) => all(on(more).out, ({ type }) => type?.name === "WaitingScores").length;
    expect([has({}), has({ proof: false }), has({ archived: true }), has({ unchecked: false, proof: false })]).toEqual([1, 1, 0, 0]);
    const view = on({});
    const tell = one(view.out, "WaitingScores").props.onCount;
    expect(words(view.out)).not.toContain("for your server");
    tell({ of: 1, soon: false });
    await settle();
    expect(words(view.out)).toContain("One score waits for your server. Look at it");
    expect(all(view.out, ({ props }) => !!props.to && words(props.children).startsWith("Look at"))[0]!.props.to.search).toBe("?view=waiting");
    tell({ of: 1200, soon: true });
    await settle();
    expect(words(view.out)).toContain("1,200 scores wait for your server. The oldest one is deleted within a day. Look at them");
    // The page stays when the person goes to another board, and the count of this one with it.
    app.boards = [{ ...board, key: "weekly", unchecked: false, proof: false }];
    params = { board: "weekly" };
    view.draw();
    expect(words(view.out)).not.toContain("for your server");
  });
});

describe("the list of events", () => {
  it("says that it has nothing that a game sent itself", async () => {
    const { Events } = await page("events");
    const says = async (events: object[], more: object) => {
      Object.assign(app, { today: { events: 1, refused: {} }, last_event_at: "2026-12-26T00:00:00.000Z" }, more);
      answer = () => ({ events });
      const view = show<any>(() => Events());
      await settle();
      const list = loaded(view.out);
      return `${all(list, ({ type }) => type?.name === "Empty")[0]?.props.title ?? ""} ${words(list)}`;
    };
    const ONLY = "This list has events from your server only. Scores and actions that the game sends itself are not in it.";
    expect(await says([], {})).toContain(`No event from your server in the log ${ONLY}`);
    expect(await says([], { last_event_at: null })).not.toContain(ONLY);
    const event = { id: 1, received_at: new Date().toISOString(), player: "p", refused: null, scores: [], actions: [] };
    expect(await says([event], { last_event_at: event.received_at })).not.toContain(ONLY);
    expect(await says([event], { boards: [{ key: "arcade", unchecked: true }] })).toContain(ONLY);
  });
});

describe("the numbers of today", () => {
  const DAY = new Date().toISOString().slice(0, 10);
  const line = (id: number, more: object = {}) => ({ id, received_at: `${DAY}T00:00:00.${String(id).padStart(3, "0")}Z`, player: "ann", handle: "h", refused: null, board: null, scores: [{ board: "daily", period: DAY, result: "counted" }], actions: [], ...more });
  const old = (id: number) => line(id, { received_at: "2026-01-01T10:00:00.000Z" });
  const day = (events: object, refused: object[] = [], players = 2) => ({ day: DAY, players, events: { listed: 0, why: [], ...events }, refused });
  /** What the page says below its fields: the count of the day, then the list or the empty state. */
  const says = async (address: string, answered: { events: object[]; today: object | null }) => {
    const { Events, DayCount } = await page("events");
    query = address;
    app.last_event_at = `${DAY}T00:00:00.000Z`;
    answer = () => answered;
    const view = show<any>(() => Events());
    await settle();
    const tree = loaded(view.out);
    const head = all(tree, ({ type }) => type === DayCount).map(({ props }) => words(DayCount(props))).join("");
    const list = one(tree, "List").props;
    const shown = list.all.filter(list.wanted).map(({ id }: { id: number }) => id);
    const empty = all(list.children, ({ type }) => type?.name === "Empty")[0] ?? all(list.children, ({ type }) => type?.name === "NoneFits")[0];
    return { view, tree, head, shown, empty: `${empty?.props.title ?? "none fits"} ${words(empty)}` };
  };

  it("draws 25 lines at first and more on request, with a heading where the time changes", async () => {
    const minutes = (n: number) => ({ received_at: new Date(Date.now() - n * 60_000).toISOString() });
    const { tree } = await says("", { events: Array.from({ length: 40 }, (_, i) => line(40 - i, minutes(i < 3 ? 0.1 : 5))), today: null });
    const list = inside(one(tree, "List"));
    const lines = () => all(list.out, ({ type }) => type?.name === "Line").length;
    expect([lines(), all(list.out, ({ type }) => type === "h2").map((title) => words(title))]).toEqual([25, ["In the last minute", "In the last hour"]]);
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => run());
    press(list.out, "Show more");
    await settle();
    expect(lines()).toBe(40);
    expect(all(list.out, ({ props }) => props?.children === "Show more")).toEqual([]);
    const { groupOf } = await page("events");
    const noon = Date.parse("2026-12-22T12:00:00Z");
    expect(["2026-12-22T02:00:00Z", "2026-12-21T23:00:00Z", "2026-12-18T02:00:00Z"].map((time) => groupOf(time, noon))).toEqual(["Earlier today", "Yesterday", "Dec 18"]);
  });

  it("has only the lines of today, and says nothing more when none is missing", async () => {
    const { shown, head } = await says("day=today", { events: [line(3), line(2), old(1)], today: day({ n: 2, listed: 2 }) });
    expect(shown).toEqual([3, 2]);
    expect(head).toMatch(/^2 events today, since midnight UTC[^.]*\.$/);
    expect((await says("", { events: [line(3), old(1)], today: day({ n: 1, listed: 1 }) })).shown).toEqual([3, 1]);
  });

  it("says how many have no line, and why", async () => {
    const some = await says("day=today", { events: [line(3)], today: day({ n: 5000, listed: 1, why: ["full", "game"] }) });
    expect(some.head).toContain("4,999 of them have no line here. We keep the last 100 events that counted");
    expect(some.head).toContain("Scores and actions that the game sends itself count too, and never get a line.");
    const none = await says("day=today", { events: [], today: day({ n: 3, why: ["game"] }) });
    expect(none.head).toContain("They have no line here.");
    expect(none.empty).toContain("No line for today's events");
    const quiet = await says("day=today", { events: [old(1)], today: day({ n: 0 }) });
    expect(quiet.head).toMatch(/^0 events today/);
    expect(quiet.empty).toContain("No event yet today");
  });

  it("explains an import, whose one line is many events", async () => {
    const { head } = await says("day=today", { events: [line(3, { call: "import_results", n: 500, player: null, scores: [] })], today: day({ n: 500, listed: 500 }) });
    expect(head).toContain("500 events today");
    expect(head).toContain("An import is one line");
  });

  it("opens the refused ones of one reason, also when we only have the count", async () => {
    const refused = [{ reason: "over_budget", n: 5, listed: 0, why: ["limit"] }, { reason: "too_old", n: 1, listed: 1, why: [] }];
    const events = [line(4, { refused: "too_old", player: null, scores: [] }), line(3)];
    const both = await says("day=today&show=refused", { events, today: day({ n: 2, listed: 2 }, refused) });
    expect(both.shown).toEqual([4]);
    expect(both.head).toContain("6 refused today");
    expect(both.head).toContain("5 have no line here, only their reason:5a spending limit is reached over_budgetA spending limit or a share of the day stopped these.");
    const limit = await says("day=today&show=refused&why=over_budget", { events, today: day({ n: 2, listed: 2 }, refused) });
    expect(limit.shown).toEqual([]);
    expect(limit.head).toContain("5 refused today");
    expect(limit.empty).toContain("No line for these");
    const nothing = await says("day=today&show=refused", { events: [line(3)], today: day({ n: 1, listed: 1 }) });
    expect(nothing.head).toContain("Nothing was refused today");
    expect(nothing.empty).toContain("Nothing was refused today");
  });

  it("does not claim that a line is missing when one event was refused twice", async () => {
    const twice = line(3, { scores: ["a", "b"].map((board) => ({ board, period: DAY, result: "refused", reason: "closed" })) });
    const { head } = await says("day=today&show=refused", { events: [twice], today: day({ n: 1, listed: 1 }, [{ reason: "closed", n: 2, listed: 2, why: [] }]) });
    expect(head).toContain("2 refused today");
    expect(head).toContain("each one counts");
    expect(head).not.toContain("no line");
  });

  it("compares nothing on a test app, whose clock is not that of the counts", async () => {
    app.ahead = 3 * 86_400_000;
    const later = new Date(Date.now() + app.ahead).toISOString();
    const { shown, head, tree } = await says("day=today", { events: [line(3, { received_at: later }), line(2)], today: null });
    expect(shown).toEqual([3]);
    expect(head).toBe("");
    expect(words(tree)).toContain(`This is ${later.slice(0, 10)}, today by the clock of this test app.`);
  });

  it("counts the whole day while a player or a board is typed, and doesn't say that nothing was refused", async () => {
    const events = [line(4, { refused: "closed", board: "speed", player: null, scores: [] })];
    const { head, shown } = await says("day=today&show=refused&why=speed", { events, today: day({ n: 1, listed: 1 }, [{ reason: "closed", n: 1, listed: 1, why: [] }]) });
    expect(shown).toEqual([4]);
    expect(head).toMatch(/^1 refused today, .*Below are the ones that fit “speed”\.$/);
  });

  it("doesn't claim on a test app that nothing was refused, because a limit writes no line", async () => {
    for (const query of ["day=today&show=refused", "show=refused"]) {
      const { tree } = await says(query, { events: [line(3)], today: null });
      const none = all(one(tree, "List").props.children, ({ type }) => type?.name === "NoLine")[0]!;
      expect(words(none.type(none.props))).toContain("A spending limit or a share of the day stopped these.");
    }
  });

  it("keeps the day in the address when the kind changes, and the other way round", async () => {
    const { view } = await says("day=today&show=refused&why=closed", { events: [line(3)], today: day({ n: 1, listed: 1 }) });
    const picks = all(view.out, ({ type }) => type?.name === "Pick");
    picks.find(({ props }) => props.label === "Which events")!.props.onChange("all");
    expect(String(setQuery.mock.lastCall![0])).toBe("day=today");
    picks.find(({ props }) => props.label === "Which days")!.props.onChange("all");
    expect(String(setQuery.mock.lastCall![0])).toBe("show=refused");
  });

  it("says what a call did or wanted, and what is left of a deleted player", async () => {
    const { Did, fits, nobodyOf } = await page("events");
    const did = (more: object) => {
      const tree = Did({ event: line(1, more) });
      return tree.type?.name === "Refused" ? words(tree.type(tree.props)) : words(tree);
    };
    expect(did({ call: "import_results", n: 1500, scores: [] })).toBe("imported 1,500 results");
    expect(did({ call: "spend", refused: "not_enough", player: null, scores: [] })).toContain("refused to take points from a player: the player doesn't have enough not_enough");
    expect(did({ gone: true, player: null, scores: [] })).toContain("The player was deleted");
    expect(nobodyOf(line(1, { gone: true }))).toBe("deleted player");
    expect(nobodyOf(line(1, { call: "delete" }))).toBe("no player named");
    expect(nobodyOf(line(1, { call: "look", refused: "bad_name" }))).toBe("player not kept");
    expect(fits(line(1, { call: "import_results", n: 3, player: null, scores: [] }), "imported 3")).toBe(true);
  });

  it("lists who played today, and says where the others went", async () => {
    const { NewestList, PlayedToday } = await page("players");
    answer = () => ({ day: { day: DAY, players: 2 }, players: [], next: null });
    const view = show<any>(() => NewestList({ typed: "", today: true }));
    await settle();
    expect(calls[0]!.url).toBe("/api/apps/a1/players?played=today");
    const head = one(loaded(view.out), "PlayedToday").props;
    expect(head).toMatchObject({ players: 2, here: 0, more: false });
    const said = (more: object) => words(PlayedToday({ ...head, ...more }));
    expect(said({})).toMatch(/^2 players played today, since midnight UTC.*None of them is here any more, because they were deleted or became one with another player since\.$/);
    expect(said({ players: 1 })).toContain("That player isn't here any more, because the player was deleted");
    expect(said({ here: 1 })).toContain("1 of them isn't in the list");
    expect(said({ here: 2 })).not.toContain("because");
    expect(said({ here: 1, more: true })).not.toContain("because"); // The rest can be on the next page.
    expect(said({ players: null })).toContain("by the clock of this test app");
    expect(said({ players: 0 })).toMatch(/^0 players played today/);
  });
});

describe("the signing keys", () => {
  const KEY = `sr_gk_${"k".repeat(43)}`;
  const path = "/api/apps/a1/signing-keys";
  const open = async (versions: number[], boards: object[] = [{ key: "arcade", title: "Arcade", unchecked: true, signed: true }]) => {
    const { SigningKeys } = await page("keys");
    app.boards = boards;
    let keys = versions.map((version) => ({ version, made: 1798000000000 }));
    answer = ({ url, method, body }) => {
      if (method === "GET") return { keys };
      if (url.endsWith("/show")) return { version: body.version, key: KEY };
      if (url.endsWith("/end")) return (keys = keys.filter(({ version }) => version !== body.version)), { ended: true };
      const made = { version: versions.length + 1, made: 1798000000000 };
      keys = [...keys, made];
      return made;
    };
    const view = show<any>(() => SigningKeys());
    await settle();
    return { view, shown: () => loaded(view.out) };
  };
  const codes = (tree: unknown) => all(tree, ({ type }) => type?.name === "Code");
  const buttons = (tree: unknown) => all(tree, ({ type }) => type?.name === "Button").map(({ props }) => words(props.children));

  it("say what is missing while no key and no board could use one, and offer no button to make one", async () => {
    for (const boards of [[], [{ key: "a", title: "A" }, { key: "b", title: "B", unchecked: true, archived: true }]]) {
      const { view } = await open([], boards);
      expect(one(view.out, "Empty").props.title).toBe("Nothing to sign yet");
      expect(all(view.out, ({ type }) => type?.name === "Loaded")).toEqual([]);
    }
    expect(all((await open([1], [])).view.out, ({ type }) => type?.name === "Empty")).toEqual([]);
    expect(words((await open([], [{ key: "arcade", title: "Arcade", unchecked: true }])).view.out)).toContain("No board needs a signature yet.");
  });

  it("show a key only when it is asked for, with a copy button, and in no address", async () => {
    const { view, shown } = await open([1, 2]);
    expect(codes(shown())).toEqual([]);
    expect(calls).toHaveLength(1);
    press(shown(), "Show signing key 2");
    await settle();
    expect(calls.at(-1)).toMatchObject({ url: `${path}/show`, method: "POST", body: { version: 2 } });
    expect(codes(shown()).map(({ props }) => [props.what, props.children])).toEqual([["signing key 2", KEY]]);
    const { Code } = await page("ui");
    expect(one(Code(codes(shown())[0]!.props), "Copy").props.text).toBe(KEY);
    expect(calls.some(({ url }) => url.includes("sr_gk_"))).toBe(false);
    expect(all(view.out, ({ props }) => [props.to, props.href].some((to) => String(to).includes("sr_gk_")))).toEqual([]);
    expect(JSON.stringify(tell.mock.calls)).not.toContain("sr_gk_");
    press(shown(), "Hide signing key 2");
    await settle();
    expect(codes(shown())).toEqual([]);
  });

  it("make one more, end one after a question, and stop at five", async () => {
    const { view, shown } = await open([1]);
    press(shown(), "Make a signing key");
    await settle();
    expect(calls.find(({ method }) => method === "POST")).toMatchObject({ url: path, body: {} });
    expect(tell).toHaveBeenLastCalledWith("Signing key 2 is made. The older ones still work.");
    calls = [];
    press(shown(), "End signing key 1");
    await settle();
    expect(calls).toEqual([]);
    expect(words(one(view.out, "Ask"))).toContain("An ended key can't come back.");
    one(view.out, "Ask").props.onYes();
    await settle();
    expect(calls[0]).toMatchObject({ url: `${path}/end`, body: { version: 1 } });
    expect(words(shown())).not.toContain("Signing key 1made");
    expect(buttons((await open([1, 2, 3, 4, 5])).shown())).not.toContain("Make a signing key");
  });

  it("take the keyboard to the line of the fifth, whose button is gone", async () => {
    const { shown } = await open([1, 2, 3, 4]);
    const { on, off, lines } = desk("signing-keys");
    lines(one(shown(), "ul").props.ref, 5);
    off("body");
    press(shown(), "Make a signing key");
    await vi.waitFor(() => expect(on()).toBe("button 4"));
  });

  it("give a viewer the numbers only, and a stopped app a way to end one", async () => {
    app.status = "suspended";
    expect(buttons((await open([1])).shown())).toEqual(["Show signing key 1", "End signing key 1"]);
    app.may = { boards: false, manage: false, clear: false, messages: false };
    const { shown } = await open([1]);
    expect(buttons(shown())).toEqual([]);
    expect(words(shown())).toContain("An owner or an admin of Night Owl can see the keys.");
  });
});

describe("the analytics page", () => {
  it("reads what the code for the game needs only once it is opened", async () => {
    const { Analytics } = await page("analytics");
    answer = ({ url }) => (url.includes("/setup") ? {} : { opens_from: "2026-12-01", days: [], span: { opens: 0 }, countries: [], other_countries: 0, platforms: [], sources: [], goals: [] });
    const view = show<any>(() => Analytics());
    await settle();
    const opens = inside(one(loaded(viewOf(view.out, "opens")), "OpensOf"));
    const code = () => all(opens.out, ({ type }) => type?.name === "OpenLine");
    expect(code()).toHaveLength(0);
    one(opens.out, "details").props.onToggle({ currentTarget: { open: true } });
    await settle();
    expect(code()).toHaveLength(1);
  });
});

describe("a line that moves up or down", () => {
  it("takes its place, and leaves the keyboard on a button that works", async () => {
    const { moved } = await page("ui");
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => run());
    const focused: string[] = [];
    const at = (name: string) => ({ focus: () => focused.push(name) });
    const button = { ...at("pressed"), parentElement: { querySelector: at } };
    expect(moved(["a", "b", "c"], 0, 1, button)).toEqual(["b", "a", "c"]);
    expect(moved(["a", "b", "c"], 1, 1, button)).toEqual(["a", "c", "b"]);
    expect(moved(["a", "b", "c"], 1, -1, button)).toEqual(["b", "a", "c"]);
    expect(focused).toEqual(["pressed", "[data-back]", "[data-on]"]);
  });
});
