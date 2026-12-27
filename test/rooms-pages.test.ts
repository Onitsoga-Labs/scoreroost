import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ladder, roomAnswer, roomKind } from "../worker/schemas";
import { type Element, all, mount, one, settle, words } from "./hooks";

/* The pages of the rooms, pressed without a browser (test/hooks.ts). The server is made up: each test says what it answers. */

let app: any;
let params: Record<string, string> = {};
let query = "";
const went = vi.fn();
const tell = vi.fn<(text: string, action?: { label: string; run: () => void }) => void>();
vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hooks")).hooks }));
vi.mock("react-router", async (original) => ({
  ...(await original<object>()),
  useParams: () => params,
  useLocation: () => ({ hash: "", key: "one", pathname: "/app/a1/rooms", search: "" }),
  useNavigate: () => went,
  useSearchParams: () => [new URLSearchParams(query), () => {}],
}));
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }), Words: () => null }));
vi.mock("../src/ui", async (original) => ({ ...(await original<object>()), useTell: () => tell }));

// By a glob, as in test/kit.test.ts: the types of a browser are not here.
const PAGES = import.meta.glob<Record<string, any>>("../src/{live-rooms,room-forms,ratings}.tsx");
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
const loaded = (tree: unknown) => {
  const { from, children } = one(tree, "Loaded").props;
  return children(from.data);
};
const has = (tree: unknown, name: string, says = "") => all(tree, ({ type, props }) => (typeof type === "string" ? type : type?.name) === name && words(props.children).includes(says)).length > 0;
const press = (tree: unknown, label: string) => one(tree, "Button", (props) => words(props.children).startsWith(label)).props.onClick({ currentTarget: null });
const field = (tree: unknown, label: string) => all(tree, ({ props }) => typeof props.label === "string" && props.label.startsWith(label))[0]!.props;
const posts = () => calls.filter(({ method }) => method === "POST");

const DUEL = { ...roomKind.parse({ key: "duel", title: "Duel", seats: { least: 2, most: 2 }, moves: "turns", turn_seconds: 30 }), reads: "A match for 2 players." };
const COUNTS = { open: 1, running: 2, waits: 1, ended_7d: 40, disputed_7d: 2, stopped_7d: 0, too_long_7d: 0 };
const NUMBERS = { ...COUNTS, kinds: { duel: COUNTS }, ladders: [], list: [], next: null };
const EMPTY = { streaks: [], currencies: [], goals: [], counters: [], rules: [], leagues: [], segments: [], rooms: [], ladders: [] };
const BOARD = { key: "ratings", title: "Ratings", mode: "latest", order: "high", ties: "shared", archived: false };

beforeEach(() => {
  const nothing = { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: "visible", getElementById: () => null };
  vi.stubGlobal("document", nothing);
  app = { id: "a1", name: "Nest", status: "live", for_children: false, workspace: { id: "w", name: "Night Owl" }, may: { read: true, boards: true, manage: true, clear: true }, boards: [BOARD] };
  [params, query, calls] = [{}, "", []];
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

it("says what rooms are and what players must be told while an app has none, and offers the button only to who may press it", async () => {
  const { RoomsPage } = await page("live-rooms");
  answer = ({ url }) => (url.endsWith("/setup") ? EMPTY : NUMBERS);
  const first = async () => {
    const view = show(() => RoomsPage());
    await settle();
    return loaded(view.out);
  };
  const open = await first();
  expect(one(open, "Empty").props).toMatchObject({ sign: "room", title: "No room kinds yet" });
  expect(one(open, "Need").props.of).toBe("rooms");
  expect(one(open, "Go").props.to).toBe("+new");
  app.may = { read: true };
  const read = await first();
  expect([has(read, "Go"), has(read, "p", "An owner or an admin of Night Owl")]).toEqual([false, true]);
  app.may = { read: true, boards: true, manage: true };
  app.for_children = true;
  const closed = await first();
  expect([has(closed, "Go"), has(closed, "p", "made for children")]).toEqual([false, true]);
});

it("turns a kind off as it is now, and offers the way back", async () => {
  const { RoomsPage } = await page("live-rooms");
  let title = "Duel";
  answer = ({ url, method }) => (method === "POST" ? { saved: true } : url.endsWith("/setup") ? { ...EMPTY, rooms: [{ ...DUEL, title }] } : NUMBERS);
  const view = show(() => RoomsPage());
  await settle();
  const kinds = inside(one(loaded(view.out), "Kinds"));
  const line = () => inside(one(kinds.out, "Kind"));
  title = "Quick duel"; // A teammate, or an agent.
  one(line().out, "Switch").props.onChange(false);
  await settle();
  const { reads: _, ...duel } = DUEL;
  expect(posts().at(-1)!.body).toEqual({ rooms: [{ ...duel, title: "Quick duel", off: true }], check: false });
  expect(tell.mock.lastCall![0]).toBe("Duel is off.");
  tell.mock.lastCall![1]!.run();
  await settle();
  expect(posts().at(-1)!.body.rooms[0].off).toBe(false);

  app.may = { read: true }; // A viewer reads only.
  kinds.draw();
  expect([has(line().out, "Switch"), has(line().out, "Go")]).toEqual([false, false]);
});

it("says which messages about turns a match over days has, and opens the text that is missing", async () => {
  const { RoomsPage } = await page("live-rooms");
  const long = { ...DUEL, turn_seconds: 86_400, away_seconds: null };
  let setup: object = { ...EMPTY, rooms: [DUEL], messages: { inbox_days: 30, push: null }, templates: [] };
  answer = ({ url }) => (url.endsWith("/setup") ? setup : NUMBERS);
  const turns = async () => {
    const view = show(() => RoomsPage());
    await settle();
    const [part] = all(loaded(view.out), ({ type }) => type?.name === "TurnMessages");
    return part && inside(part).out;
  };
  const says = (tree: unknown) => [all(tree, ({ type }) => type?.name === "State").map(({ props }) => words(props.children)), all(tree, ({ type }) => type?.name === "Go").map(({ props }) => props.to)];
  expect(await turns()).toBeUndefined(); // Nobody closes the game in this one.
  const has = (rooms: object[], templates: object[], more: object = {}) => (setup = { ...setup, rooms, templates, ...more });
  has([long], []);
  expect(says(await turns())).toEqual([["no text yet", "no text yet"], ["/app/a1/messages/text/+new?on=room&of=your_turn", "/app/a1/messages/text/+new?on=room&of=turn_ends"]]);
  // One text for all news about a match also says that it's their turn, and never reminds.
  has([long], [{ key: "any", on: "room", of: null, off: false }]);
  expect(says(await turns())).toEqual([["on", "no text yet"], ["/app/a1/messages/text/any", "/app/a1/messages/text/+new?on=room&of=turn_ends"]]);
  has([long], [{ key: "soon", on: "room", of: "turn_ends", hours_before: 6, off: true }]);
  const off = await turns();
  expect(says(off)[0]).toEqual(["no text yet", "off"]);
  expect(words(off)).toContain("6 hours before the time is over");
  has([long], [], { messages: null });
  const none = await turns();
  expect([says(none), words(none).includes("Messages to players are off")]).toEqual([[[], []], true]);
  for (const rooms of [[{ ...long, off: true }], [{ ...long, turn_seconds: 3600 }]]) expect((has(rooms, []), await turns())).toBeUndefined();
});

it("makes a kind that the server takes, whatever was chosen before", async () => {
  const { EditRoomKind } = await page("room-forms");
  answer = ({ method }) => (method === "POST" ? { saved: true, rooms: [{ key: "duel", reads: "A match.", result: "created" }] } : { ...EMPTY, ladders: [{ key: "ranked", title: "Ranked", off: false, board: "ratings", referee: "agree", reads: "" }] });
  const view = show(() => EditRoomKind());
  const edit = inside(view.out);
  await settle();
  const form = inside(loaded(edit.out));
  const sheet = () => one(form.out, "RoomSheet").props;
  const set = async (label: string, to: unknown) => {
    const names = all(form.out, ({ props }) => props.label === label)[0]!;
    names.props.onChange(to);
    await settle();
  };
  expect(sheet().lacks).toBe("Add a title.");
  await set("Title", "Duel");
  expect(roomKind.parse(sheet().item)).toEqual(sheet().item);
  expect(sheet().item).toMatchObject({ key: "duel", moves: "turns", turn_seconds: 30, round_seconds: null, away_seconds: 60, matchmaking: null, ladder: null });

  await set("Players can close the game between moves", true);
  await set("Seconds for a turn", "86400");
  expect(sheet().item).toMatchObject({ away_seconds: null, turn_seconds: 86_400 });
  await set("Who moves when", "together");
  expect(sheet().item).toMatchObject({ round_seconds: 30 });
  await set("Who moves when", "turns"); // Our 30 seconds don't end a match over days.
  expect(sheet().item).toMatchObject({ away_seconds: null, round_seconds: null });
  await set("Who moves when", "free"); // It can't run over days.
  await set("Who says how it ended", "agree");
  await set("Ladder", "ranked");
  await set("For the winner", "match_won");
  await set("Players can look for a match", true);
  await set("Only players with the same", "language, map");
  expect(roomKind.safeParse(sheet().item).error).toBeUndefined();
  expect(sheet().item).toMatchObject({ away_seconds: 60, turn_seconds: null, ladder: "ranked", counts_as: { won: "match_won" }, matchmaking: { wait_seconds: 60, match_on: ["language", "map"] } });
  await set("Who says how it ended", "none"); // A ladder and an action need a referee.
  expect(sheet().item).toMatchObject({ ladder: null, counts_as: null });
  await set("Who moves when", "together");
  await set("Seconds for a round", "");
  expect([sheet().item, sheet().lacks]).toEqual([null, "One field is not right yet."]);
  await set("Seconds for a round", "20");
  await set("Fewest players", "3");
  expect([sheet().item, field(form.out, "Most players").wrong]).toEqual([null, "This can't be lower than the fewest players."]);
  await set("Most players", "4");
  expect(roomKind.safeParse(sheet().item).success).toBe(true);

  const frame = inside(one(form.out, "RoomSheet"));
  one(frame.out, "form").props.onSubmit({ preventDefault() {} });
  await settle();
  expect(posts().at(-1)!.body).toEqual({ rooms: [sheet().item], check: false });
  expect(went).toHaveBeenCalledWith("/app/a1/rooms#room-duel");
});

it("offers a ladder only the boards that can show ratings, and says in words why another one can't", async () => {
  const { EditLadder } = await page("room-forms");
  app.boards = [{ ...BOARD, key: "daily", mode: "best" }, BOARD, { ...BOARD, key: "used" }, { ...BOARD, key: "low", order: "low" }];
  let no = false;
  answer = ({ method }) => (method === "POST" ? (no ? Response.json({ error: "wrong_board", message: "`because` says why.", because: "limits" }, { status: 409 }) : { saved: true }) : { ...EMPTY, ladders: [{ key: "old", title: "Old", off: false, board: "used", referee: "server", reads: "" }] });
  const edit = inside(show(() => EditLadder()).out);
  await settle();
  const form = inside(loaded(edit.out));
  expect(field(form.out, "Board that shows").options.map(({ value }: any) => value)).toEqual(["ratings"]);
  field(form.out, "Title").onChange("Ranked");
  await settle();
  const { item } = one(form.out, "RoomSheet").props;
  expect(ladder.parse(item)).toEqual({ key: "ranked", title: "Ranked", off: false, board: "ratings", referee: "server" });
  no = true;
  const frame = inside(one(form.out, "RoomSheet"));
  await new Promise((done) => setTimeout(done, 300)); // The check waits until nobody types.
  await settle();
  expect(words(one(frame.out, "Wrong").props.children)).toBe("This board has limits for scores that a game sends. Choose another one.");
  expect(one(frame.out, "SaveRow").props.disabled).toBe(true);

  app.may.manage = false;
  expect(one(inside(show(() => EditLadder()).out).out, "None").props.text).toContain("An owner or an admin");
});

const ROOM = "0123456789abcdef0123456789abcdef";
const MATCH = {
  room: ROOM, kind: "duel", state: "waits", ref: "final-7", made_at: "2026-12-27T10:00:00.000Z", ranked: true, seats: [{ seat: 0, player: "ann" }, { seat: 1, player: "bob" }],
  outcome: { why: "server", counts: "later", result: [{ seat: 0, place: 1, score: 9 }, { seat: 1, place: 2, score: 4 }] }, settings: DUEL, data: null, lines: [{ n: 1, at: 1_798_365_600_000, type: "move", seat: 0, round: 1, move: { x: 3 } }], next: null,
};
const match = async (said: () => unknown) => {
  const { MatchPage } = await page("live-rooms");
  params = { room: ROOM };
  answer = ({ method }) => (method === "GET" ? said() : { duplicate: false, result: null });
  const view = show(() => MatchPage());
  await settle();
  return view;
};

it("asks before it gives the result of a match, and sends one that the server takes", async () => {
  const view = await match(() => MATCH);
  const decide = inside(one(loaded(view.out), "Decide"));
  expect(field(decide.out, "Place of ann").value).toBe("1"); // As the games reported it.
  field(decide.out, "Place of bob").onChange("1");
  await settle();
  one(decide.out, "form").props.onSubmit({ preventDefault() {} });
  await settle();
  expect(posts()).toEqual([]);
  expect(words(one(decide.out, "Ask").props.children)).toContain("ann in 1st place and bob in 1st place. It moves their ratings.");
  one(decide.out, "Ask").props.onYes();
  await settle();
  expect(posts()).toEqual([{ url: `/api/apps/a1/rooms/${ROOM}/result`, method: "POST", body: { result: [{ seat: 0, place: 1, score: 9 }, { seat: 1, place: 1, score: 4 }] } }]);
  expect(roomAnswer.safeParse(posts()[0]!.body).success).toBe(true);
  press(decide.out, "It doesn't count");
  await settle();
  one(decide.out, "Ask").props.onYes();
  await settle();
  expect(posts().at(-1)!.body).toEqual({ void: true });
});

it("adds the seat of a player who was deleted since, once the server names it", async () => {
  const view = await match(() => ({ ...MATCH, seats: [MATCH.seats[0]], outcome: { ...MATCH.outcome, result: null } }));
  const decide = inside(one(loaded(view.out), "Decide"));
  field(decide.out, "Place of ann").onChange("1");
  await settle();
  answer = () => Response.json({ error: "result_missing_seat", message: "A result names every seat.", seats: [0, 1] }, { status: 422 });
  one(decide.out, "form").props.onSubmit({ preventDefault() {} });
  await settle();
  one(decide.out, "Ask").props.onYes();
  await settle();
  expect([field(decide.out, "Place of a deleted player").value, has(decide.out, "Wrong"), has(decide.out, "Ask")]).toEqual(["", true, false]);
});

it("shows a viewer who played and how it ended, and neither the moves nor a button", async () => {
  app.may = { read: true };
  const view = await match(() => ({ ...MATCH, state: "over", outcome: { ...MATCH.outcome, why: "disputed", counts: false, result: null }, settings: null, lines: null }));
  const tree = loaded(view.out);
  expect(has(tree, "p", "The games didn't agree on a result. It doesn't count.")).toBe(true);
  expect([has(tree, "Seats"), has(tree, "Record"), has(tree, "Decide"), has(tree, "Button")]).toEqual([true, false, false, false]);
});

it("closes a match only after a yes", async () => {
  const view = await match(() => ({ ...MATCH, state: "running", outcome: null }));
  press(loaded(view.out), "Close the match");
  await settle();
  expect(posts()).toEqual([]);
  one(loaded(view.out), "Ask").props.onYes();
  await settle();
  expect(posts().map(({ url, body }) => [url, body])).toEqual([[`/api/apps/a1/rooms/${ROOM}/close`, {}]]);
});

it("shows the ratings on the page of a player, nothing where there are none, and asks before a reset", async () => {
  const { RatingsOf } = await page("ratings");
  let ratings: object[] = [];
  answer = ({ url }) => (url.endsWith("/ratings") ? { ratings } : { reset: true });
  const none = show(() => RatingsOf({ player: "ann" }));
  await settle();
  expect(none.out).toBeNull();
  expect(calls[0]).toEqual({ url: "/api/apps/a1/players/ratings", method: "POST", body: { player: "ann" } }); // No address holds the id.
  ratings = [{ ladder: "ranked", rating: 1180, games: 12, provisional: false, disputes: 3 }];
  const view = show(() => RatingsOf({ player: "ann" }));
  await settle();
  expect(words(view.out)).toContain("1,180");
  press(view.out, "Reset");
  await settle();
  expect(calls.some(({ url }) => url.endsWith("/players/rating"))).toBe(false);
  one(view.out, "Ask").props.onYes();
  await settle();
  expect(calls.find(({ url }) => url.endsWith("/players/rating"))!.body).toEqual({ player: "ann", ladder: "ranked" });
  app.may.manage = false;
  view.draw();
  expect(has(view.out, "Button")).toBe(false);
});
