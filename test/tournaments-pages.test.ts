import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { tournament } from "../worker/schemas";
import { type Element, all, mount, one, settle, words } from "./hooks";

/* The pages of the tournaments, pressed without a browser (test/hooks.ts). The server is made up: each test says what it answers. */

let app: any;
let params: Record<string, string> = {};
const went = vi.fn();
const tell = vi.fn<(text: string, action?: { label: string; run: () => void }) => void>();
vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hooks")).hooks }));
vi.mock("react-router", async (original) => ({
  ...(await original<object>()),
  useParams: () => params,
  useLocation: () => ({ hash: "", key: "one", pathname: "/app/a1/tournaments", search: "" }),
  useNavigate: () => went,
  useSearchParams: () => [new URLSearchParams(), () => {}],
}));
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }), Words: () => null }));
vi.mock("../src/tell", async (original) => ({ ...(await original<object>()), tell }));

// By a glob, as in test/kit.test.ts: the types of a browser are not here.
const PAGES = import.meta.glob<Record<string, any>>("../src/{tournaments,tournament-form}.tsx");
const page = (name: string) => PAGES[`../src/${name}.tsx`]!();

type Call = { url: string; method: string; body: any };
let calls: Call[];
let answer: (call: Call) => unknown;
const views: { end: () => void }[] = [];
const show = (run: () => any) => {
  const view = mount<any>(run);
  views.push(view);
  return view;
};
const inside = (element: Element) => show(() => element.type(element.props));
const loaded = (tree: unknown, at = 0) => {
  const { from, children } = all(tree, ({ type }) => type?.name === "Loaded")[at]!.props;
  return children(from.data);
};
const has = (tree: unknown, name: string, says = "") => all(tree, ({ type, props }) => (typeof type === "string" ? type : type?.name) === name && words(props.children).includes(says)).length > 0;
const press = (tree: unknown, label: string) => all(tree, ({ type, props }) => type?.name === "Button" && words(props.children).startsWith(label))[0]!.props.onClick({ currentTarget: null });
const field = (tree: unknown, label: string) => all(tree, ({ props }) => typeof props.label === "string" && props.label.startsWith(label))[0]!.props;
const posts = () => calls.filter(({ method }) => method === "POST");

const CUP = { ...tournament.parse({ key: "friday-cup", title: "Friday cup", kind: "knockout", starts: "2027-01-01T19:00:00Z", repeats: "week", sign_up_minutes: 1440 }), reads: "A bracket." };
const EMPTY = { streaks: [], currencies: [{ key: "gold", title: "Gold" }], goals: [], counters: [], rules: [], leagues: [], segments: [], rooms: [], ladders: [], items: [], tournaments: [] as object[] };
const ID = "abcdefghijkl";
const side = (player: string, seed: number) => ({ player, handle: player, label: player.toUpperCase(), seed });
const LINE = { id: ID, state: "running", starts_at: "2027-01-01T19:00:00.000Z", ends_at: null, sign_up_from: "2026-12-31T19:00:00.000Z", players: 3, most: 64 };
const RUNS = {
  tournament: "friday-cup", title: "Friday cup", description: null, icon: null, banner: null, kind: "knockout", ...LINE, fee: { currency: "gold", amount: 10 }, prizes: [{ to: 1, gives: [{ currency: "gold", amount: 500 }] }, { to: 4, gives: [{ currency: "gold", amount: 100 }] }],
  least: 2, best_of: 1, round: 1, rounds: 2, next_at: "2027-01-01T19:30:00.000Z", next: null,
  players_list: [{ place: 1, ...side("ann", 1) }, { place: 1, ...side("bob", 2) }, { place: 3, ...side("cat", 3), out: 1 }],
  matches: [
    { match: "1-1", round: 1, a: side("ann", 1), b: null, wins: [0, 0], winner: "a", how: "bye" },
    { match: "1-2", round: 1, a: side("bob", 2), b: side("cat", 3), wins: [1, 0], winner: "a", how: "played", ends_at: "2027-01-01T19:30:00.000Z" },
  ],
};

beforeEach(() => {
  vi.stubGlobal("document", { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: "visible", getElementById: () => null, querySelectorAll: () => [] });
  vi.stubGlobal("location", { origin: "https://copy.example", pathname: "/app/a1/tournaments" });
  app = { id: "a1", name: "Nest", status: "live", for_children: false, workspace: { id: "w", name: "Night Owl" }, may: { read: true, boards: true, manage: true, clear: true }, boards: [] };
  [params, calls] = [{}, []];
  tell.mockClear();
  went.mockClear();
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

it("says what tournaments are and what players must be told while an app has none, and offers the button only to who may press it", async () => {
  const { TournamentsPage } = await page("tournaments");
  answer = ({ url }) => (url.endsWith("/setup") ? EMPTY : { tournaments: [] });
  const first = async () => {
    const view = show(() => TournamentsPage());
    await settle();
    return loaded(view.out);
  };
  const open = await first();
  expect(one(open, "Empty").props).toMatchObject({ sign: "tournament", title: "No tournaments yet" });
  expect(one(open, "Need").props.of).toBe("tournaments");
  expect(one(open, "Go").props.to).toBe("+new");
  app.may = { read: true };
  const read = await first();
  expect([has(read, "Go"), has(read, "p", "An owner or an admin of Night Owl")]).toEqual([false, true]);
  app.may = { read: true, boards: true, manage: true };
  app.for_children = true;
  const closed = await first();
  expect([has(closed, "Go"), has(closed, "p", "made for children")]).toEqual([false, true]);
});

it("lists what is open and what ended, turns one off with a way back, and shows the code for a page only for a public one", async () => {
  const { TournamentsPage } = await page("tournaments");
  let list = [{ ...CUP, public: false }];
  const editions = [{ ...LINE, id: "openopenopen", state: "open", players: 0, starts_at: "2027-01-08T19:00:00.000Z" }, LINE, { ...LINE, id: "gonegonegone", state: "cancelled", why: "too_few", players: 1 }];
  answer = ({ url, method }) => (method === "POST" ? { saved: true } : url.endsWith("/setup") ? { ...EMPTY, tournaments: list } : url.endsWith("/public-keys") ? { keys: [{ key: "old", revoked: "2026-01-01" }, { key: "sr_pk_1", revoked: null }] } : { tournaments: [{ ...RUNS, off: false, editions }] });
  const draw = async () => {
    const view = show(() => TournamentsPage());
    await settle();
    return loaded(view.out);
  };
  const tree = await draw();
  const [now, ended] = all(inside(one(loaded(tree), "Editions")).out, ({ type }) => type?.name === "Part");
  expect(all(now, ({ type }) => type?.name === "Edition").map(({ props }) => props.one.id)).toEqual([ID, "openopenopen"]);
  expect(all(ended, ({ type }) => type?.name === "Edition").map(({ props }) => props.one.id)).toEqual(["gonegonegone"]);
  expect(words(inside(all(now, ({ type }) => type?.name === "Edition")[1]!).out)).toContain("nobody has signed up yet");
  expect(words(inside(all(ended, ({ type }) => type?.name === "Edition")[0]!).out)).toContain("Too few players");
  expect(has(tree, "OnYourPage")).toBe(false);

  const lines = inside(one(tree, "Lines"));
  one(inside(one(lines.out, "Line")).out, "Switch").props.onChange(false);
  await settle();
  const { reads: _, ...cup } = CUP;
  expect(posts().at(-1)!.body).toEqual({ tournaments: [{ ...cup, off: true }], check: false });
  tell.mock.lastCall![1]!.run();
  await settle();
  expect(posts().at(-1)!.body.tournaments[0].off).toBe(false);
  app.may = { read: true }; // A viewer reads only.
  const read = inside(one(inside(one(await draw(), "Lines")).out, "Line"));
  expect([has(read.out, "Switch"), has(read.out, "Go")]).toEqual([false, false]);

  list = [{ ...CUP, public: true }];
  const code = inside(one(await draw(), "OnYourPage"));
  await settle();
  expect(words(one(loaded(code.out), "Code").props.children)).toContain("https://copy.example/v1/public/sr_pk_1/tournaments");
});

it("shows a bracket by round, with a sentence for each match and a round to choose on a small screen", async () => {
  const { EditionPage } = await page("tournaments");
  params = { id: ID };
  answer = ({ url }) => (url.endsWith("/setup") ? EMPTY : RUNS);
  const view = show(() => EditionPage());
  await settle();
  const bracket = inside(one(loaded(view.out), "Bracket"));
  expect(field(bracket.out, "Round").options.map(({ label }: any) => label)).toEqual(["Semifinals", "Final"]);
  const rounds = () => all(bracket.out, ({ type, props }) => type === "li" && props.className !== undefined);
  expect(rounds().map(({ props }) => props.className)).toEqual(["shown", ""]);
  field(bracket.out, "Round").onChange("2");
  await settle();
  expect(rounds().map(({ props }) => props.className)).toEqual(["", "shown"]);
  expect(words(rounds()[1])).toContain("Paired after the round before.");
  const ties = all(bracket.out, ({ type }) => type?.name === "Tie").map((tie) => inside(tie).out);
  // Without an opponent there is nothing to open.
  expect(ties.map((tie) => all(tie, ({ props }) => props.className === "tie")[0]!.props.to)).toEqual([undefined, "1-2"]);
  expect(words(ties[1])).toContain("Match 1-2: BOB against CAT, BOB won 1 to 0");
  expect(words(inside(one(loaded(view.out), "Entrants")).out)).toContain("left in round 1");
});

it("reads another Swiss round only when it is chosen", async () => {
  const { EditionPage } = await page("tournaments");
  params = { id: ID };
  const swiss = { ...RUNS, kind: "swiss", round: 2, rounds: 3, matches: [{ ...RUNS.matches[1], match: "2-1", round: 2 }] };
  answer = ({ url }) => (url.endsWith("/setup") ? EMPTY : url.endsWith("?round=1") ? { ...swiss, matches: [RUNS.matches[1]] } : swiss);
  const view = show(() => EditionPage());
  await settle();
  const rounds = inside(one(loaded(view.out), "Rounds"));
  const shown = () => all(loaded(rounds.out), ({ type }) => type?.name === "Tie").map(({ props }) => props.one.match);
  expect(shown()).toEqual(["2-1"]);
  expect(calls.some(({ url }) => url.includes("round="))).toBe(false);
  field(rounds.out, "Round").onChange("1");
  await settle();
  expect(shown()).toEqual(["1-2"]);
});

it("takes a player out and cancels only after a question, and only for who may", async () => {
  const { EditionPage } = await page("tournaments");
  params = { id: ID };
  answer = ({ url, method }) => (method === "POST" ? (url.endsWith("/cancel") ? { state: "cancelled", given_back: 3 } : { in: false, given_back: 0 }) : url.endsWith("/setup") ? EMPTY : RUNS);
  const view = show(() => EditionPage());
  await settle();
  one(loaded(view.out), "Entrants").props.onRemove(RUNS.players_list[1]);
  await settle();
  expect(posts()).toEqual([]);
  expect(words(one(loaded(view.out), "Ask"))).toContain("They don't get their fee back.");
  expect(words(one(loaded(view.out), "Ask"))).toContain("They still get the prize for the place they reached.");
  one(loaded(view.out), "Ask").props.onYes();
  await settle();
  expect(posts().at(-1)).toMatchObject({ url: `/api/apps/a1/tournaments/${ID}/remove`, body: { player: "bob" } });
  press(loaded(view.out), "Cancel this run");
  await settle();
  one(loaded(view.out), "Ask").props.onYes();
  await settle();
  expect(posts().at(-1)).toMatchObject({ url: `/api/apps/a1/tournaments/${ID}/cancel`, body: {} });
  expect(tell.mock.lastCall![0]).toBe("This run is cancelled. 3 players get the fee back.");

  app.may = { read: true };
  const read = show(() => EditionPage());
  await settle();
  expect(one(loaded(read.out), "Entrants").props.onRemove).toBeUndefined();
  expect(has(loaded(read.out), "Button", "Cancel this run")).toBe(false);
});

it("says when a tournament by score ends, and then that it waits for the last scores", async () => {
  const { EditionPage } = await page("tournaments");
  params = { id: ID };
  const facts = async (ends: number) => {
    const race = { ...RUNS, kind: "score", matches: undefined, ends_at: new Date(ends).toISOString(), next_at: new Date(ends + 300_000).toISOString(), players_list: [{ place: 1, ...side("ann", 1), score: 9, out: 1 }] };
    answer = ({ url }) => (url.endsWith("/setup") ? EMPTY : race);
    const view = show(() => EditionPage());
    await settle();
    const about = inside(one(loaded(view.out), "About")).out;
    // Who left keeps their place, so they can still be taken out.
    expect(has(inside(one(loaded(view.out), "Entrants")).out, "Button", "Take out")).toBe(true);
    return [all(about, ({ type }) => type === "dt").map(({ props }) => words(props.children)), has(about, "p", "Only scores from before the end still count")];
  };
  expect(await facts(Date.now() + 600_000)).toEqual([["Start", "Players", "Ends", "Fee"], false]);
  expect(await facts(Date.now() - 60_000)).toEqual([["Start", "Players", "Ended", "Fee"], true]);
});

it("offers rooms where your server decides, after the match or move by move", async () => {
  const { EditTournament } = await page("tournament-form");
  const duel = (key: string, referee: string, most = 2) => ({ key, title: key, off: false, referee, seats: { least: 2, most } });
  answer = () => ({ ...EMPTY, rooms: [duel("after", "server"), duel("moves", "rules"), duel("fun", "agree"), duel("four", "rules", 4)] });
  const edit = show(() => EditTournament());
  await settle();
  const form = inside(one(loaded(edit.out), "Form"));
  expect(field(form.out, "Where they play").options.map(({ value }: any) => value)).toEqual(["", "after", "moves"]);
});

it("corrects who won with a reason, after a question, and leads to the rooms of the match", async () => {
  const { CupMatchPage } = await page("tournaments");
  params = { id: ID, match: "1-2" };
  const room = "0123456789abcdef0123456789abcdef";
  answer = ({ url, method }) => (method === "POST" ? { duplicate: false } : url.includes("/rooms?") ? { kind: "final", rooms: [{ room, state: "waits", game: 1, made_at: "2027-01-01T19:01:00.000Z" }] } : RUNS);
  const view = show(() => CupMatchPage());
  await settle();
  const rooms = inside(one(loaded(view.out), "RoomsOf"));
  await settle();
  expect(calls.at(-1)!.url).toBe(`/api/apps/a1/tournaments/${ID}/rooms?match=1-2`);
  expect(one(loaded(rooms.out), "Go").props.to).toBe(`/app/a1/rooms/match/${room}`);

  const fix = inside(one(loaded(view.out), "Fix"));
  expect(field(fix.out, "Who won").options).toEqual([{ value: "cat", label: "CAT" }]); // Whoever won already is no choice.
  field(fix.out, "Why").onChange("rules");
  await settle();
  one(fix.out, "form").props.onSubmit({ preventDefault: () => {} });
  await settle();
  expect(posts()).toEqual([]);
  one(fix.out, "Ask").props.onYes();
  await settle();
  expect(posts()[0]).toMatchObject({ url: `/api/apps/a1/tournaments/${ID}/fix`, body: { match: "1-2", winner: "cat", reason: "rules" } });

  app.may = { read: true };
  expect(has(inside(one(loaded(view.out), "Fix")).out, "form")).toBe(false);
  params = { id: ID, match: "9-9" };
  const none = show(() => CupMatchPage());
  await settle();
  expect(one(none.out, "Page").props.title).toBe("No match here");
});

it("makes each kind as the server takes it, and says what is missing", async () => {
  const { EditTournament } = await page("tournament-form");
  app.boards = [{ key: "race", title: "Race", mode: "best", order: "high", period: "all", archived: false }, { key: "open", title: "Open", mode: "best", period: "all", archived: false, unchecked: true }];
  answer = ({ url, method, body }) => (method === "POST" ? { saved: !body.check, tournaments: [{ key: "x", reads: "It starts.", result: "created" }] } : EMPTY);
  const edit = show(() => EditTournament());
  await settle();
  const form = inside(one(loaded(edit.out), "Form"));
  const type = async (label: string, value: unknown) => (field(form.out, label).onChange(value), await settle());
  const save = () => one(form.out, "Button", (props) => props.type === "submit").props;
  expect(save().disabled).toBe(true);
  const names = all(form.out, ({ props }) => props.label === "Title")[0]!;
  names.props.onChange("Friday cup");
  await settle();
  expect(words(form.out)).toContain("Write when it starts.");
  await type("First start", "2027-01-01 19:00");
  expect(save().disabled).toBe(false);
  press(form.out, "Add a prize");
  await settle();
  expect(words(form.out)).toContain("Add what each prize gives.");
  await type("What it gives", [{ kind: "currency", key: "gold", amount: "500" }]);
  await type("Entering costs something", true);
  await type("Fee", "10");
  const send = async () => {
    one(form.out, "form").props.onSubmit({ preventDefault: () => {} });
    await settle();
    return posts().at(-1)!.body.tournaments[0];
  };
  const cup = await send();
  expect(tournament.parse(cup)).toEqual(cup);
  expect(cup).toMatchObject({ kind: "knockout", starts: "2027-01-01T19:00:00.000Z", fee: { currency: "gold", amount: 10 }, prizes: [{ to: 1, gives: [{ currency: "gold", amount: 500 }] }] });
  expect(went).toHaveBeenCalledWith("/app/a1/tournaments#tournament-friday-cup");

  await type("How it is played", "swiss");
  await type("Rounds", "4");
  const swiss = await send();
  expect([tournament.parse(swiss), swiss.rounds]).toEqual([swiss, 4]);
  await type("How it is played", "score");
  expect(field(form.out, "Board").options.map(({ value }: any) => value)).toEqual(["race"]); // Nobody checks the scores of the other one.
  const score = await send();
  expect([tournament.parse(score), score.board]).toEqual([score, "race"]);
  await type("How often", "day"); // A sign-up can't be longer than the time between two starts.
  await type("Minutes to sign up", "1441");
  expect(save().disabled).toBe(true);
});

it("opens a tournament with what it has, and sends it back unchanged", async () => {
  const { EditTournament } = await page("tournament-form");
  params = { key: "friday-cup" };
  const deep = { not: ["balance.gold", ">", 5] };
  const old = { ...CUP, when: deep, best_of: 3, prizes: [{ to: 1, gives: [{ currency: "gold", amount: 5 }] }], starts: "2027-01-01T19:00:00.000Z" };
  answer = ({ url, method, body }) => (method === "POST" ? { saved: !body.check } : { ...EMPTY, tournaments: [old] });
  const edit = show(() => EditTournament());
  await settle();
  const form = inside(one(loaded(edit.out), "Form"));
  expect(has(form.out, "p", "more levels than this form shows")).toBe(true);
  expect(one(form.out, "SaveRow").props.dirty).toBe(false);
  one(form.out, "form").props.onSubmit({ preventDefault: () => {} });
  await settle();
  const { reads: _, ...sent } = old;
  expect(posts().at(-1)!.body).toEqual({ tournaments: [sent], check: false });
});

it("reads a match again only while its tournament still goes on", async () => {
  const { CupMatchPage } = await page("tournaments");
  params = { id: ID, match: "1-2" };
  let state = "done";
  answer = ({ url }) => (url.includes("/rooms?") ? { kind: "final", rooms: [] } : { ...RUNS, state });
  const after = async (minutes: number) => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    try {
      const view = show(() => CupMatchPage());
      await settle();
      inside(one(loaded(view.out), "RoomsOf"));
      await settle();
      const before = calls.length;
      await vi.advanceTimersByTimeAsync(minutes * 60_000);
      await settle();
      view.end();
      return calls.length - before;
    } finally {
      vi.useRealTimers();
    }
  };
  expect(await after(5)).toBe(0);
  state = "running";
  expect(await after(1)).toBeGreaterThan(0);
});

it("says that later runs go ahead only for a tournament that repeats and is on", async () => {
  const { EditionPage } = await page("tournaments");
  params = { id: ID };
  let line: object = CUP;
  answer = ({ url }) => (url.endsWith("/setup") ? { ...EMPTY, tournaments: [line] } : RUNS);
  const asked = async () => {
    const view = show(() => EditionPage());
    await settle();
    press(loaded(view.out), "Cancel this run");
    await settle();
    return words(one(loaded(view.out), "Ask")).includes("Later runs still go ahead.");
  };
  expect(await asked()).toBe(true);
  line = { ...CUP, off: true };
  expect(await asked()).toBe(false);
  line = { ...CUP, repeats: "never" };
  expect(await asked()).toBe(false);
});

it("shows the tournaments of one player, and nothing while there are none", async () => {
  const { TournamentsOf, clockWords, nextSignUp, prizePlaces, roundName } = await page("tournaments");
  let list: object[] = [];
  answer = () => ({ tournaments: list });
  const none = show(() => TournamentsOf({ player: "ann" }));
  await settle();
  expect(none.out).toBeNull();
  list = [{ id: ID, tournament: "friday-cup", title: "Friday cup", starts_at: LINE.starts_at, state: "cancelled", place: null, out: null, fee: 10, paid: true }];
  const some = show(() => TournamentsOf({ player: "ann" }));
  await settle();
  expect(words(some.out)).toContain("No place yet, paid a fee of 10, got the fee back");
  expect(posts().at(-1)!.body).toEqual({ player: "ann" });

  expect(clockWords("2027-01-01T19:00:00Z", "UTC")).toMatch(/19:00 UTC$/);
  expect(clockWords("2027-01-01T19:00:00Z", "Asia/Tokyo")).toMatch(/^Sat.*04:00 your time \(Fri.*19:00 UTC\)$/);
  expect(clockWords("2027-01-01T19:00:00Z", "Europe/Berlin")).toMatch(/^Fri.*20:00 your time \(19:00 UTC\)$/);
  const at = (time: string) => Date.parse(time);
  expect(nextSignUp(CUP, [], at("2026-12-01T00:00:00Z"))).toBe(at("2026-12-31T19:00:00Z"));
  expect(nextSignUp(CUP, [], at("2027-01-01T19:00:00Z"))).toBe(at("2027-01-07T19:00:00Z"));
  expect(nextSignUp(CUP, [{ state: "open" }], 0)).toBe("open");
  expect(nextSignUp({ ...CUP, repeats: "never" }, [], at("2027-01-01T19:00:00Z"))).toBeNull();
  expect(nextSignUp(CUP, [{ state: "running" }, { state: "running" }], 0)).toBe("full");
  expect(nextSignUp(CUP, [{ state: "running" }], 0)).toEqual(expect.any(Number));
  // A run that was cancelled before its start leaves that start out.
  const gone = (starts_at: string) => ({ state: "cancelled", starts_at });
  expect(nextSignUp(CUP, [gone("2027-01-01T19:00:00.000Z")], at("2026-12-31T20:00:00Z"))).toBe(at("2027-01-07T19:00:00Z"));
  expect(nextSignUp(CUP, [gone("2027-01-08T19:00:00.000Z")], at("2027-01-02T00:00:00Z"))).toBe(at("2027-01-14T19:00:00Z"));
  expect(nextSignUp({ ...CUP, repeats: "never" }, [gone("2027-01-01T19:00:00.000Z")], at("2026-12-31T20:00:00Z"))).toBeNull();
  expect(prizePlaces([{ to: 1 }, { to: 2 }, { to: 4 }])).toEqual(["Place 1", "Place 2", "Places 3 to 4"]);
  expect([1, 2, 3, 4].map((round) => roundName(round, 4))).toEqual(["Round 1", "Quarterfinals", "Semifinals", "Final"]);
});
