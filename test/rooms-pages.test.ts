import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { missesOf } from "../worker/live-room/referee";
import { ROOMS } from "../worker/numbers";
import { ladder, moduleRoomKind, roomAnswer, roomKind } from "../worker/schemas";
import { type Element, all, mount, one, settle, viewOf, words } from "./hooks";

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
vi.mock("../src/tell", async (original) => ({ ...(await original<object>()), tell }));

// By a glob, as in test/kit.test.ts: the types of a browser are not here.
const PAGES = import.meta.glob<Record<string, any>>("../src/{live-rooms,room-forms,module-rooms,ratings}.tsx");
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
/** What stands in one view of the page of the rooms. */
const shown = (view: { out: unknown }, at = "") => viewOf(loaded(view.out), at);

const DUEL = { ...roomKind.parse({ key: "duel", title: "Duel", seats: { least: 2, most: 2 }, moves: "turns", turn_seconds: 30 }), reads: "A match for 2 players." };
const MODULE = { hash: "0a1b2c3d".padEnd(64, "0"), bytes: 2000, uploaded_at: "2026-12-28T12:00:00.000Z", can: { judge: true, room: false, rules: null }, fault: null };
const COUNTS = { open: 1, running: 2, waits: 1, ended_7d: 40, disputed_7d: 2, stopped_7d: 0, too_long_7d: 0, rules_failed_7d: 0 };
const NUMBERS = { ...COUNTS, kinds: { duel: COUNTS }, ladders: [], list: [], next: null };
const EMPTY = { streaks: [], currencies: [], goals: [], counters: [], rules: [], leagues: [], segments: [], rooms: [], ladders: [], module_rooms: [] };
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
    return shown(view);
  };
  const open = await first();
  expect(one(open, "Empty").props).toMatchObject({ sign: "room", title: "No room kinds yet" });
  expect(one(open, "Need").props.of).toBe("rooms");
  expect(one(open, "Go").props.to).toBe("/app/a1/rooms/+new");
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
  const kinds = inside(one(shown(view, "+kinds"), "Kinds"));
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
    const [part] = all(shown(view, "+kinds"), ({ type }) => type?.name === "TurnMessages");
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
  // Only a kind with teams left behind has the third line, and one text for all news about a match doesn't cover it.
  const teams = { from: "server", offer: 3, keep_days: 30 };
  has([{ ...long, stand_ins: teams }], [{ key: "any", on: "room", of: null, off: false }]);
  expect(says(await turns())).toEqual([["on", "no text yet", "no text yet"], ["/app/a1/messages/text/any", "/app/a1/messages/text/+new?on=room&of=turn_ends", "/app/a1/messages/text/+new?on=room&of=stand_in"]]);
  has([{ ...long, turn_seconds: 60, stand_ins: teams }], [{ key: "team", on: "room", of: "stand_in", off: false }]); // Nobody is reminded of so short a turn.
  expect(says(await turns())).toEqual([["on"], ["/app/a1/messages/text/team"]]);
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
  expect(went).toHaveBeenCalledWith("/app/a1/rooms/+kinds#room-duel");
});

const editKind = async (setup: object = EMPTY) => {
  const { EditRoomKind } = await page("room-forms");
  answer = ({ method }) => (method === "POST" ? { saved: true, rooms: [] } : setup);
  const edit = inside(show(() => EditRoomKind()).out);
  await settle();
  const form = inside(loaded(edit.out));
  return {
    out: () => form.out,
    item: () => one(form.out, "RoomSheet").props.item,
    set: async (label: string, to: unknown) => (field(form.out, label).onChange(to), await settle()),
    there: (label: string) => all(form.out, ({ props }) => typeof props.label === "string" && props.label.startsWith(label)).length > 0,
    may: (label: string, value: string) => !field(form.out, label).options.find((one: any) => one.value === value).disabled,
  };
};

it("lets a server judge each move only where players take turns, and sends what fits", async () => {
  const LADDER = { off: false, board: "ratings", reads: "" };
  const form = await editKind({ ...EMPTY, ladders: [{ ...LADDER, key: "fun", title: "Fun", referee: "agree" }, { ...LADDER, key: "ranked", title: "Ranked", referee: "server" }] });
  await form.set("Title", "Words");
  await form.set("Who moves when", "together");
  await form.set("Rounds", "5");
  expect(form.may("Who says how it ended", "rules")).toBe(false);
  await form.set("Who moves when", "turns");
  await form.set("Seconds for a round", "nonsense"); // It is not on the page any more, so it can't stop the save.
  expect([form.item(), form.may("Who says how it ended", "rules"), has(form.out(), "MoveHook")]).toEqual([null, true, false]);
  await form.set("Who says how it ended", "rules");
  expect([form.there("Rounds"), form.there("Seconds for a round"), form.may("Who moves when", "together"), form.may("Who moves when", "free"), has(form.out(), "MoveHook")]).toEqual([false, false, false, false, true]);
  expect(all(inside(one(form.out(), "MoveHook")).out, ({ props }) => props.href === "/docs/match-rules")).toHaveLength(1);
  expect(field(form.out(), "Ladder").options.map(({ value }: any) => value)).toEqual(["", "ranked"]);
  await form.set("Ladder", "ranked");
  await form.set("Players can close the game between moves", true);
  expect(roomKind.parse(form.item())).toEqual(form.item());
  expect(form.item()).toMatchObject({ referee: "rules", moves: "turns", rounds: 1, round_seconds: null, away_seconds: null, ladder: "ranked" });
  await form.set("Who says how it ended", "server"); // What was written before is still there.
  await form.set("Seconds for a round", "");
  expect(form.item()).toMatchObject({ referee: "server", rounds: 5, ladder: "ranked" });
});

it("lets strangers wait with the game closed only in a match over days", async () => {
  const form = await editKind();
  await form.set("Title", "Words");
  await form.set("Players can look for a match", true);
  expect([form.there("Days to wait"), form.item().matchmaking.wait_days]).toEqual([false, null]);
  await form.set("Players can close the game between moves", true);
  expect(form.item().matchmaking.wait_days).toBeNull();
  await form.set("Days to wait", "7");
  expect(roomKind.parse(form.item())).toEqual(form.item());
  expect(form.item().matchmaking.wait_days).toBe(7);
  await form.set("Days to wait", "8");
  expect(form.item()).toBeNull();
  await form.set("Players can close the game between moves", false); // What is hidden can't stop the save.
  expect(form.item().matchmaking.wait_days).toBeNull();
});

it("takes any ladder when no match moves its ratings", async () => {
  const LADDER = { off: false, board: "ratings", reads: "" };
  const form = await editKind({ ...EMPTY, ladders: [{ ...LADDER, key: "fun", title: "Fun", referee: "agree" }, { ...LADDER, key: "ranked", title: "Ranked", referee: "server" }] });
  const offered = () => field(form.out(), "Ladder").options.map(({ value }: any) => value);
  await form.set("Title", "Words");
  expect(form.there("Matches move these ratings")).toBe(false);
  await form.set("Who says how it ended", "server");
  expect(offered()).toEqual(["", "ranked"]);
  expect(form.there("Matches move these ratings")).toBe(false); // Without a ladder there is nothing to turn off.
  await form.set("Ladder", "ranked");
  await form.set("Matches move these ratings", false);
  expect([offered(), form.item().rated]).toEqual([["", "fun", "ranked"], false]);
  await form.set("Ladder", "fun");
  expect(form.item()).toMatchObject({ ladder: "fun", rated: false });
  await form.set("Who says how it ended", "none"); // Its ratings can still find opponents.
  expect(roomKind.parse(form.item())).toEqual(form.item());
  expect(form.item()).toMatchObject({ ladder: "fun", rated: false, referee: "none" });
  await form.set("Who says how it ended", "server");
  await form.set("Matches move these ratings", true);
  expect(form.item()).toMatchObject({ ladder: null, rated: true });
});

it("lets players leave a team behind only where your server plays that side, and says what is missing", async () => {
  const form = await editKind();
  const LEAVE = "Players can leave a team behind";
  const team = () => field(form.out(), LEAVE);
  await form.set("Title", "Arena");
  expect(team()).toMatchObject({ disabled: true, checked: false, about: "This needs “Your server, move by move” under “Who says how it ended” and “Players can close the game between moves”." });
  await form.set("Who says how it ended", "rules");
  await form.set("Players can close the game between moves", true);
  await form.set("Most players", "3");
  expect(team()).toMatchObject({ disabled: true, about: "This needs exactly 2 players." });
  await form.set("Most players", "2");
  expect([team().disabled, form.item().stand_ins]).toEqual([false, null]);
  await form.set(LEAVE, true);
  expect(form.item().stand_ins).toEqual({ from: "server", offer: 3, keep_days: 30 });
  expect(all(form.out(), ({ type }) => type?.name === "Need").map(({ props }) => props.of)).toContain("stand_ins");
  await form.set("Who saves it", "signed_in");
  await form.set("How many a player can choose", "5");
  await form.set("Days until it is deleted", "90");
  expect(roomKind.parse(form.item())).toEqual(form.item());
  expect(form.item().stand_ins).toEqual({ from: "signed_in", offer: 5, keep_days: 90 });
  await form.set("Days until it is deleted", "91");
  expect(form.item()).toBeNull();
  await form.set("Who says how it ended", "server"); // Then nothing is left behind, and the hidden number can't stop the save.
  expect([form.item().stand_ins, team().checked]).toEqual([null, false]);
});

it("keeps every setting of a kind that was made over the API", async () => {
  params = { key: "arena" };
  const { reads, ...arena } = { ...DUEL, key: "arena", title: "Arena", away_seconds: null, referee: "rules", ladder: "fun", rated: false, matchmaking: { wait_seconds: 60, match_on: [], wait_days: 3 }, stand_ins: { from: "everyone", offer: 4, keep_days: 7 } };
  const form = await editKind({ ...EMPTY, rooms: [{ ...arena, reads }], ladders: [{ key: "fun", title: "Fun", off: false, board: "ratings", referee: "agree", reads: "" }] });
  expect(form.item()).toEqual(arena);
});

it("asks how many turns a player can miss, and says ours where nothing is written", async () => {
  const form = await editKind();
  await form.set("Title", "Words");
  const usual = (away_seconds: number | null) => `our usual ${missesOf({ ...DUEL, away_seconds, missed: null })}.`;
  expect([form.item().missed, field(form.out(), "Missed turns").hint.endsWith(usual(60))]).toEqual([null, true]);
  await form.set("Players can close the game between moves", true);
  expect(field(form.out(), "Missed turns").hint.endsWith(usual(null))).toBe(true);
  expect(has(form.out(), "p", "waits 7 days for players, or 2 hours if a guest made it. The match ends 30 days after the last move, and after 365 days")).toBe(true);
  expect(field(form.out(), "Seconds for a turn").hint).toContain("1,209,600, which is 14 days.");
  await form.set("Missed turns", "2");
  expect(form.item().missed).toBe(2);
  await form.set("Missed turns", String(ROOMS.misses + 1));
  expect(form.item()).toBeNull();
  await form.set("Who moves when", "free"); // No clock, so nothing to miss.
  expect([form.there("Missed"), form.item().missed]).toEqual([false, null]);
  await form.set("Who moves when", "together");
  await form.set("Missed rounds", "4");
  expect(form.item().missed).toBe(4);
});

it("says whether a webhook judges the moves, and leads to it", async () => {
  const form = await editKind({ ...EMPTY, rooms: [] });
  await form.set("Who says how it ended", "rules");
  let module: object | null = null;
  let possible = true;
  const says = async (webhooks: object[]) => {
    answer = ({ url }) => (url.endsWith("/rules-module") ? { possible, module } : { webhooks, messages: [] });
    const part = inside(one(form.out(), "MoveHook"));
    await settle();
    const tree = loaded(part.out);
    return [one(tree, "State").props.is, words(tree), all(tree, ({ props }) => !!props.to)[0]!.props.to];
  };
  const hook = { id: "h1", url: "https://rules.example/moves", events: ["room.move"], off: false, failing_since: null };
  expect(await says([{ ...hook, events: ["room.finished"] }])).toEqual(["warn", expect.stringContaining("Nothing judges the moves yet"), "/app/a1/keys/webhooks"]);
  expect(await says([{ ...hook, off: true }])).toEqual(["warn", expect.stringContaining("is off"), "/app/a1/keys/webhooks"]);
  expect(await says([hook])).toEqual(["good", expect.stringContaining("rules.example"), "/app/a1/keys/webhooks"]);
  module = MODULE; // It takes the place of the webhook, also in a copy that can't run it.
  expect(await says([hook])).toEqual(["good", expect.stringContaining("Your module judges"), "/app/a1/rooms/+module"]);
  possible = false;
  expect(await says([hook])).toEqual(["warn", expect.stringContaining("can't run your module"), "/app/a1/rooms/+module"]);
});

it("counts the matches that ended because the server gave no good answer, and leads to the reason", async () => {
  const { RoomsPage } = await page("live-rooms");
  let failed = 4;
  answer = ({ url }) => (url.endsWith("/setup") ? { ...EMPTY, rooms: [DUEL] } : { ...NUMBERS, rules_failed_7d: failed });
  const now = async () => {
    const view = show(() => RoomsPage());
    await settle();
    const [, week] = all(shown(view), ({ type }) => type?.name === "Loaded");
    return inside(one(week!.props.children(week!.props.from.data), "LastWeek")).out;
  };
  const some = await now();
  expect([words(some).includes("No good answer from your rules4 10%"), has(some, "WhatFailed")]).toEqual([true, true]);
  failed = 0;
  expect(has(await now(), "WhatFailed")).toBe(false);
  const view = await match(() => ({ ...MATCH, state: "over", outcome: { why: "rules_failed", counts: false, result: null } }));
  const link = inside(one(loaded(view.out), "WhatFailed"));
  expect(link.out.props.to).toBe("/app/a1/keys/webhooks");
  answer = () => ({ possible: true, module: MODULE });
  const mine = inside(one(loaded(view.out), "WhatFailed"));
  await settle();
  expect(mine.out.props.to).toBe("/app/a1/rooms/+module");
});

it("shows the rooms of a module on the first view, also when the app has no other kind", async () => {
  const { RoomsPage } = await page("live-rooms");
  answer = ({ url }) => (url.endsWith("/setup") ? { ...EMPTY, module_rooms: [{ key: "guess", title: "Guess", off: false, reads: "" }] } : url.endsWith("/module-rooms") ? { open: 4, results: { waiting: 2, since: null }, fault: null } : NUMBERS);
  const view = show(() => RoomsPage());
  await settle();
  const first = shown(view);
  expect([has(first, "Empty"), has(first, "Now")]).toEqual([false, false]);
  const rooms = inside(one(first, "ModuleNow"));
  await settle();
  expect(all(inside(one(loaded(rooms.out), "RoomFacts")).out, ({ type }) => type?.name === "Figure").map(({ props }) => props.n)).toEqual([4, 2]);
});

/** The two parts about the developer's module, on a page that was just opened. */
const moduleParts = async () => {
  const { RoomsPage } = await page("live-rooms");
  const view = show(() => RoomsPage());
  await settle();
  const parts = inside(one(shown(view, "+module"), "ModuleParts"));
  await settle();
  return {
    mine: () => inside(one(parts.out, "YourModule")),
    rooms: async () => {
      const rooms = inside(one(parts.out, "RoomsOfModule"));
      await settle();
      return rooms;
    },
    has: (name: string) => has(parts.out, name),
  };
};
const choose = async (tree: unknown) => {
  const upload = inside(one(tree, "Upload"));
  one(upload.out, "input").props.onChange({ target: { files: [new Blob(["x"])], value: "" } });
  await settle();
};
const puts = () => calls.filter(({ method }) => method === "PUT").map(({ url }) => url);

it("takes the module that judges the moves, says what went wrong with it, and asks before it goes", async () => {
  let now: object = { possible: false, module: null };
  let kinds: object[] = [DUEL];
  answer = ({ url, method }) => (method === "PUT" ? { result: "saved", module: MODULE } : method === "DELETE" ? { removed: true } : url.endsWith("/setup") ? { ...EMPTY, rooms: kinds } : url.endsWith("/rules-module") ? now : NUMBERS);
  let mine = (await moduleParts()).mine(); // Also before any kind has rules of its own, so that a person finds what a module is.
  kinds = [{ ...DUEL, referee: "rules" }];
  mine = (await moduleParts()).mine();
  expect(words(loaded(mine.out))).toContain("Workers Paid");
  expect([has(loaded(mine.out), "Button"), has(loaded(mine.out), "Upload")]).toEqual([false, false]);
  now = { possible: true, module: null };
  mine = (await moduleParts()).mine();
  await choose(loaded(mine.out));
  expect(puts()).toEqual(["/api/apps/a1/rules-module"]);
  expect(tell.mock.lastCall![0]).toBe("The module is uploaded. It judges each match that starts from now on.");
  now = { possible: true, module: { ...MODULE, fault: { at: MODULE.uploaded_at, because: "views" } } };
  mine = (await moduleParts()).mine();
  expect(words(loaded(mine.out))).toContain("0a1b2c3d");
  expect(words(loaded(mine.out))).toContain("up to 4 KB each");
  expect(words(loaded(mine.out))).toContain("Judges movesyesRuns roomsnoRules versionnone");
  expect(has(loaded(mine.out), "Pick")).toBe(false); // It runs no room, so no older one is open.
  press(loaded(mine.out), "Remove");
  await settle();
  expect(calls.some(({ method }) => method === "DELETE")).toBe(false);
  one(mine.out, "Ask").props.onYes();
  await settle();
  expect(calls.some(({ method }) => method === "DELETE")).toBe(true);
  app.may = { read: true };
  mine = (await moduleParts()).mine();
  expect([has(loaded(mine.out), "Button"), has(loaded(mine.out), "Upload"), has(loaded(mine.out), "p", "An owner or an admin")]).toEqual([false, false, true]);
});

const NEST = { ...moduleRoomKind.parse({ key: "nest", title: "Nest", place: "near" }), reads: "Your module runs it." };
const RUNS = { ...MODULE, can: { judge: false, room: true, rules: "7" } };

it("says what a module room is and what it needs, and offers the buttons only to who may press them", async () => {
  answer = ({ url }) => (url.endsWith("/setup") ? EMPTY : url.endsWith("/rules-module") ? { possible: true, module: null } : NUMBERS);
  let rooms = await (await moduleParts()).rooms();
  expect(words(rooms.out)).toContain("A webhook with the event “A module room has a result”.");
  expect(all(rooms.out, ({ props }) => props.to === "/app/a1/keys/webhooks")).toHaveLength(1);
  expect(one(rooms.out, "Go").props.to).toBe("/app/a1/rooms/+new?module");
  expect(has(rooms.out, "Upload")).toBe(false); // The one upload is above, with the module.
  expect(calls.some(({ url }) => url.endsWith("/module-rooms"))).toBe(false); // Nothing to count yet.
  app.may = { read: true };
  rooms = await (await moduleParts()).rooms();
  expect([has(rooms.out, "Go"), has(rooms.out, "p", "An owner or an admin")]).toEqual([false, true]);
});

it("sums up the module, its kinds and the open rooms, once something is there", async () => {
  let module: object | null = null;
  let kinds: object[] = [];
  answer = ({ url }) => (url.endsWith("/setup") ? { ...EMPTY, module_rooms: kinds } : url.endsWith("/rules-module") ? { possible: true, module } : url.endsWith("/webhooks") ? { webhooks: [], messages: [] } : { open: 14, results: { waiting: 0, since: null }, fault: null });
  const sum = async () => /(1|No) module, (no kind of module room|\d+ kinds? of module rooms)(, \d+ rooms? open)?/.exec(words((await moduleParts()).mine().out))?.[0];
  expect(await sum()).toBeUndefined();
  module = RUNS;
  expect(await sum()).toBe("1 module, no kind of module room"); // No kind, so no room is counted.
  kinds = [NEST, { ...NEST, key: "other" }];
  expect(await sum()).toBe("1 module, 2 kinds of module rooms, 14 rooms open");
  module = null;
  expect(await sum()).toBe("No module, 2 kinds of module rooms, 14 rooms open");
});

it("says on the other views that a module runs kinds of its own, only while some are on", async () => {
  const { RoomsPage } = await page("live-rooms");
  let setup: object = { ...EMPTY, module_rooms: [{ ...NEST, off: true }] };
  answer = ({ url }) => (url.endsWith("/setup") ? setup : url.endsWith("/module-rooms") ? { open: 0, results: { waiting: 0, since: null }, fault: null } : NUMBERS);
  const read = async () => {
    const view = show(() => RoomsPage());
    await settle();
    const kinds = inside(one(shown(view, "+kinds"), "Kinds"));
    const rooms = inside(one(shown(view), "ModuleNow"));
    await settle();
    return { kinds: words(kinds.out), now: words(loaded(rooms.out)) };
  };
  expect((await read()).kinds).toContain("No room kind yet, so no one can play.");
  setup = { ...EMPTY, module_rooms: [NEST] };
  const alone = await read();
  expect([alone.kinds.includes("No room kind here. Your module runs 1 kind."), alone.now.includes("aren't in the lists")]).toEqual([true, false]);
  setup = { ...EMPTY, rooms: [DUEL], module_rooms: [NEST, { ...NEST, key: "other" }] };
  const both = await read();
  expect([both.kinds.includes("Your module runs 2 more kinds."), both.now.includes("aren't in the lists")]).toEqual([true, true]);
});

it("warns on the line of a kind that nothing judges, and on no other", async () => {
  const { RoomsPage } = await page("live-rooms");
  let kind: object = { ...DUEL, referee: "rules" };
  let webhooks: object[] = [{ id: "h1", url: "https://rules.example/", events: ["room.move"], off: true }];
  let module: object | null = null;
  let possible = true;
  answer = ({ url }) => (url.endsWith("/setup") ? { ...EMPTY, rooms: [kind] } : url.endsWith("/webhooks") ? { webhooks, messages: [] } : url.endsWith("/rules-module") ? { possible, module } : NUMBERS);
  const line = async () => {
    const view = show(() => RoomsPage());
    await settle();
    const kinds = inside(one(shown(view, "+kinds"), "Kinds"));
    await settle();
    return words(inside(one(kinds.out, "Kind")).out);
  };
  expect(await line()).toContain("Nothing judges the moves.");
  webhooks = [{ ...webhooks[0], off: false }];
  expect(await line()).not.toContain("No match can start");
  module = MODULE; // It judges in place of the webhook, and only where the copy can run it.
  possible = false;
  expect(await line()).toContain("This copy can't run your module.");
  possible = true;
  expect(await line()).not.toContain("No match can start");
  [module, webhooks] = [null, []];
  for (const other of [{ ...DUEL, referee: "rules", off: true }, DUEL]) {
    kind = other;
    calls = [];
    expect(await line()).not.toContain("No match can start");
    expect(calls.some(({ url }) => url.endsWith("/webhooks"))).toBe(false); // Nothing to ask about.
  }
});

it("says which room kinds move a ladder, and warns when none uses it", async () => {
  const { RoomsPage } = await page("live-rooms");
  const LINE = { key: "ranked", title: "Ranked", off: false, board: "ratings", referee: "server", reads: "" };
  let rooms: object[] = [];
  let ladders: object[] = [LINE];
  answer = ({ url }) => (url.endsWith("/setup") ? { ...EMPTY, rooms, ladders } : { ...NUMBERS, ladders: [{ ladder: "ranked", steps: [] }] });
  const line = async () => {
    const view = show(() => RoomsPage());
    await settle();
    const list = inside(one(shown(view, "+ladders"), "Ladders"));
    const tree = inside(one(list.out, "Ladder")).out;
    const named = all(tree, ({ type }) => type?.name === "KindLinks").map((links) => all(inside(links).out, ({ props }) => !!props.to).map(({ props }) => props.to));
    return { words: words(tree), named };
  };
  const unused = await line();
  expect([unused.words.includes("No room kind uses it"), unused.words.includes("No one has a rating yet."), unused.named]).toEqual([true, false, []]);
  rooms = [{ ...DUEL, ladder: "ranked" }, { ...DUEL, key: "practice", ladder: "ranked", rated: false }, { ...DUEL, key: "gone", ladder: "ranked", off: true }];
  const used = await line();
  expect([used.words.includes("No room kind uses it"), used.words.includes("No one has a rating yet."), used.named]).toEqual([false, true, [["/app/a1/rooms/+kinds#room-duel"], ["/app/a1/rooms/+kinds#room-practice"]]]);
  ladders = [{ ...LINE, off: true }];
  expect((await line()).named).toEqual([]);
});

it("says whether a webhook tells your server that a match it decides has ended", async () => {
  const form = await editKind();
  expect(has(form.out(), "EndHook")).toBe(false);
  await form.set("Who says how it ended", "server");
  const says = async (webhooks: object[]) => {
    answer = () => ({ webhooks, messages: [] });
    const part = inside(one(form.out(), "EndHook"));
    await settle();
    return one(loaded(part.out), "State").props.is;
  };
  const hook = { id: "h1", url: "https://rules.example/", events: ["room.finished"], off: false };
  expect([await says([]), await says([{ ...hook, events: ["room.move"] }]), await says([{ ...hook, off: true }]), await says([hook])]).toEqual(["warn", "warn", "warn", "good"]);
});

it("shows how many module rooms are open, which results wait and what failed, and turns a kind off", async () => {
  let module: object = MODULE; // It judges, and runs no room.
  let hooks: object[] = [];
  answer = ({ url, method }) =>
    method === "POST" ? { saved: true } : url.endsWith("/setup") ? { ...EMPTY, module_rooms: [NEST] } : url.endsWith("/rules-module") ? { possible: true, module } : url.endsWith("/webhooks") ? { webhooks: hooks, messages: [] }
      : { open: 3, results: { waiting: 2, since: "2026-12-28T11:00:00.000Z" }, fault: { at: MODULE.uploaded_at, because: "webhook_503" } };
  let rooms = await (await moduleParts()).rooms();
  expect([has(rooms.out, "State", "No module runs rooms yet"), has(rooms.out, "State", "No webhook takes results")]).toEqual([true, true]);
  module = RUNS;
  hooks = [{ id: "h1", url: "https://rules.example/results", events: ["room.result"], off: false }];
  rooms = await (await moduleParts()).rooms();
  expect([has(rooms.out, "State", "No module runs rooms yet"), has(rooms.out, "State", "No webhook takes results")]).toEqual([false, false]);
  const numbers = loaded(rooms.out);
  expect(one(numbers, "RoomFacts").props.now).toMatchObject({ open: 3, results: { waiting: 2, since: "2026-12-28T11:00:00.000Z" } });
  expect(all(numbers, ({ type }) => (type as { name?: string }).name === "When").map(({ props }) => props.time)).toEqual([MODULE.uploaded_at]);
  expect(words(numbers)).toContain("We sent a result to your webhook. Your server answered 503.");
  const line = inside(one(rooms.out, "KindLine"));
  expect(all(line.out, ({ props }) => !!props.to)[0]!.props.to).toBe("/app/a1/rooms/nest?module");
  one(line.out, "Switch").props.onChange(false);
  await settle();
  const { reads: _, ...nest } = NEST;
  expect(posts().at(-1)!.body).toEqual({ module_rooms: [{ ...nest, off: true }], check: false });
});

it("shows what the file can do, and asks what open module rooms do before it takes a new one", async () => {
  answer = ({ url, method }) => (method === "PUT" ? { result: "saved", module: RUNS } : url.endsWith("/setup") ? { ...EMPTY, module_rooms: [NEST] } : url.endsWith("/rules-module") ? { possible: true, module: RUNS } : url.endsWith("/webhooks") ? { webhooks: [], messages: [] } : { open: 1, results: { waiting: 0, since: null }, fault: null });
  const mine = (await moduleParts()).mine();
  expect(words(loaded(mine.out))).toContain("Judges movesnoRuns roomsyesRules version7");
  await choose(loaded(mine.out));
  expect(tell.mock.lastCall![0]).toBe("The module is uploaded. New module rooms use it.");
  one(loaded(mine.out), "Pick").props.onChange("follow");
  await settle();
  await choose(loaded(mine.out));
  expect(puts()).toEqual(["/api/apps/a1/rules-module", "/api/apps/a1/rules-module?older=follow"]);
  expect(tell.mock.lastCall![0]).toBe("The module is uploaded. Open module rooms move to it.");
});

it("saves a module room kind near its players only after a yes to the warning, with the usual close codes", async () => {
  const { EditRoomKind } = await page("room-forms");
  const { CLOSES } = await page("room-forms");
  expect(Object.fromEntries(CLOSES.map(([name, usual]: [string, number]) => [name, usual]))).toEqual(moduleRoomKind.parse({ key: "a", title: "A" }).close);
  query = "module";
  answer = ({ method }) => (method === "POST" ? { saved: true, module_rooms: [{ key: "nest", reads: "Your module runs it." }] } : EMPTY);
  const edit = inside(show(() => EditRoomKind()).out);
  await settle();
  const form = inside(loaded(edit.out));
  const item = () => one(form.out, "RoomSheet").props.item;
  field(form.out, "Title").onChange("Nest");
  await settle();
  expect(moduleRoomKind.parse(item())).toEqual(moduleRoomKind.parse({ key: "nest", title: "Nest" }));
  field(form.out, "Where a match is stored").onChange("near");
  await settle();
  expect(words(form.out)).toContain("Matches of this kind are stored near your players, which can be outside the EU, until they are over. Cloudflare can keep a backup of them for up to 30 days. Say so in your privacy notice.");
  expect([item(), one(form.out, "RoomSheet").props.lacks]).toEqual([null, "Tick the box about your privacy notice."]);
  one(form.out, "Check", (props) => props.label === "Our privacy notice will say this").props.onChange(true);
  await settle();
  expect(item().place).toBe("near");
  field(form.out, "Noisy").onChange("12");
  await settle();
  expect([item(), one(form.out, "RoomSheet").props.lacks]).toEqual([null, "One field under More settings is not right yet."]);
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
  expect(one(frame.out, "Button", (props) => props.type === "submit").props.disabled).toBe(true);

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

it("says whose team the other side of a match was", async () => {
  for (const [who, says] of [[{ player: "bob", house: null }, "bob left this behind"], [{ player: null, house: "wren" }, "Your opponent wren"], [{ player: null, house: null }, "took back since"]] as const) {
    const view = await match(() => ({ ...MATCH, state: "over", seats: [MATCH.seats[0]], stand_in: { seat: 1, ...who } }));
    const rows = all(inside(one(loaded(view.out), "Seats")).out, ({ type }) => type === "tr").slice(1);
    expect(rows.map(words)).toEqual([expect.stringContaining("ann"), expect.stringContaining(says)]);
    expect(words(rows[0])).not.toContain("behind");
  }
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
