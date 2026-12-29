import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import type { AppInfo, BoardLine, EventLine } from "../worker/contract";
import { setup } from "../worker/schemas";
import { room } from "./room";

/* The overview, the events and the keys: what they work out by themselves. */

const load = async (files: Record<string, () => Promise<Record<string, any>>>) => Object.values(files)[0]!();
const { codesOf, covered, fits, fixOf, kindsOf, partsOf } = await load(import.meta.glob<Record<string, any>>("../src/events.tsx"));
const { spanOf, spread } = await load(import.meta.glob<Record<string, any>>("../src/live.tsx"));
const { todayOf } = await load(import.meta.glob<Record<string, any>>("../src/app.tsx"));
const { keyIn, hookTrouble } = await load(import.meta.glob<Record<string, any>>("../src/keys.tsx"));

const MINUTE = 60_000;
const DAY = 86_400_000;
const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const event = (more: Partial<EventLine> = {}): EventLine => ({ id: 1, received_at: new Date(NOW).toISOString(), player: "ada-7", handle: "h", refused: null, board: null, scores: [{ board: "daily", period: "2026-12-22", result: "counted" }], actions: [], ...more });
const board = (key: string, more: object = {}) => ({ key, title: key, period: "day", closes_after: 0, opens_before: 0, least: null, most: null, ...more }) as unknown as BoardLine;

describe("the wire of events", () => {
  const every = (gap: number, n: number) => Array.from({ length: n }, (_, i) => NOW - i * gap);

  it("covers minutes for a busy app and days for a quiet one", () => {
    expect(spanOf(every(100, 100), NOW)).toBe(0); // One minute.
    expect(spanOf(every(3000, 100), NOW)).toBe(1); // Five.
    expect(spanOf([NOW, NOW - DAY, NOW - 6 * DAY], NOW)).toBe(7); // All seven days, and nothing is left out.
    expect(spanOf([NOW - 9 * DAY], NOW)).toBe(7);
    expect(spanOf([NOW], NOW)).toBe(1);
  });

  it("gets shorter only when there is room to spare", () => {
    const near = every(4.8 * MINUTE, 2); // Just under five minutes.
    expect(spanOf(near, NOW)).toBe(1);
    expect(spanOf(near, NOW, 2)).toBe(2);
    expect(spanOf(every(MINUTE, 2), NOW, 2)).toBe(1);
  });

  it("lets new events in as far apart as they came, and all of them in time", () => {
    expect(spread([NOW, NOW + 1000, NOW + 3000], 3400)).toEqual([0, 1000, 3000]);
    expect(spread([NOW, NOW + MINUTE], 3400)).toEqual([0, 3400]);
    expect(spread([NOW, NOW], 3400)).toEqual([0, 0]);
  });
});

describe("what an event did", () => {
  const mixed = event({ scores: [{ board: "daily", period: "", result: "refused", reason: "closed" }, { board: "high", period: "", result: "counted" }, { board: "week", period: "", result: "kept" }], actions: [{ name: "puzzle", amount: 3 }] });

  it("says it in short, and finds every reason", () => {
    expect(partsOf(mixed).map(({ text }: { text: string }) => text)).toEqual(["refused on daily: the period was over", "counted on high", "kept the older result on week", "did puzzle (3)"]);
    expect(codesOf(mixed)).toEqual(["closed"]);
    expect(codesOf(event({ refused: "too_old", scores: [] }))).toEqual(["too_old"]);
    expect(codesOf(event())).toEqual([]);
  });

  it("is found by its player, a board, an action or a reason", () => {
    for (const text of ["ADA", " week ", "puz", "closed", "was over"]) expect(fits(mixed, text), text).toBe(true);
    expect(fits(mixed, "bob")).toBe(false);
    expect(fits(event({ player: null, refused: "unknown_board", board: "dayly", scores: [] }), "dayly")).toBe(true);
  });

  it("names the change that ends a refusal, only where it knows it", () => {
    const boards = [board("daily", { closes_after: 90 }), board("high", { least: 0, most: 500 })];
    expect(fixOf("unknown_board", "dayly", boards).line).toEqual(['"board": ', '"daily"', ""]);
    expect(fixOf("unknown_board", "arena", boards)).toMatchObject({ go: { to: "boards/+new" } });
    expect(fixOf("unknown_board", "arena", boards).line).toBeUndefined();
    expect(fixOf("tiebreak_missing", "daily", boards).line.join("")).toBe('{ "board": "daily", "score": 27, "tiebreak": 90 }');
    expect(fixOf("out_of_range", "high", boards).say).toBe("`high` counts scores from 0 up to 500.");
    expect(fixOf("closed", "daily", boards).say).toContain("90 minutes more");
    expect(fixOf("not_recent", "hot", [board("hot", { period: "last_7_days" })]).say).toBe("`hot` counts the last 7 days only, and this result is older.");
    expect(fixOf("too_old", null, boards)).toEqual({});
    expect(fixOf("unknown_board", "daily", boards)).toEqual({}); // The board was made since.
  });
});

it("adds to today only what came after the app was read", () => {
  const app = { today: { events: 10, used: 0, players: 4, refused: { closed: 1 }, last_line: 1 } } as Pick<AppInfo, "today">;
  const later = event({ id: 2, received_at: new Date(NOW + 1000).toISOString(), refused: "closed", scores: [] });
  expect(todayOf(app, [later, event()])).toEqual({ events: 11, players: 4, refused: { closed: 2 } });
  // An import is one line and many events, and it can come in the same moment as the last line that the app knew.
  expect(todayOf(app, [event({ id: 2, call: "import_results", n: 500, scores: [] }), event()])).toMatchObject({ events: 510, refused: { closed: 1 } });
  expect(todayOf(app)).toEqual({ events: 10, players: 4, refused: { closed: 1 } });
  expect(app.today.refused).toEqual({ closed: 1 });
});

it("makes each number of today a link to its list for today, also of a reason without a line", async () => {
  const { AppContext, Head, Refusals } = await load(import.meta.glob<Record<string, any>>("../src/app.tsx"));
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { MemoryRouter } = await import("react-router");
  const { createElement } = await import("react");
  const app = { today: { events: 13, players: 2, refused: { over_budget: 2, bad_name: 1 }, last_line: 9 }, month_players: 40, boards: [], may: {} };
  const events = [event({ id: 9, call: "look", refused: "bad_name", player: null, scores: [] })];
  const draw = (app: object) => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ["/"] }, createElement(AppContext, { value: { app } }, createElement(Head, { events }), createElement(Refusals, { events, day: "2026-12-22", wire: [], onShow: () => {} }))));
  const html = draw(app);
  for (const to of ["events?day=today", "players?played=today", "events?day=today&amp;show=refused", "events?day=today&amp;show=refused&amp;why=over_budget", "events?day=today&amp;show=refused&amp;why=bad_name"]) expect(html, to).toContain(`href="/${to}"`);
  expect(html).toContain("The last one was a call to set a player&#x27;s look, name, platform or sign-in, or say they opened the game.");
  expect(html).toContain("See why");
  expect(draw({ ...app, today: { events: 0, players: 0, refused: {}, last_line: 9 } })).toContain("No event yet today");
  // What a rule of the app wanted is no fault: it needs nobody, and says so.
  expect(html).toContain("Refused today, and needs a change");
  expect(html).toContain("2 of today&#x27;s refusals need a change in your game");
  const usual = draw({ ...app, today: { events: 3, players: 2, refused: { closed: 3 }, last_line: 9 } });
  expect(usual).toContain("3 were refused by your own rules. Nothing is broken.");
  expect(usual).not.toContain("needs a change");
  expect(usual).not.toContain("What waits for you");
});

it("takes the start of a secret key from an address, and never a whole one", () => {
  expect(keyIn("#sr_sk_abcdef")).toEqual({ prefix: "sr_sk_abcdef", whole: false });
  expect(keyIn(`#sr_sk_abcdef${"x".repeat(37)}`)).toEqual({ prefix: "sr_sk_abcdef", whole: true });
  expect(keyIn("#work")).toBeUndefined();
  expect(keyIn("")).toBeUndefined();
});

it("keeps each kind of event as far back as it goes, and draws only the time that both cover", () => {
  const at = (id: number, ago: number, refused: string | null = null) => event({ id, received_at: new Date(NOW - ago).toISOString(), refused, scores: [] });
  const taken = Array.from({ length: 100 }, (_, i) => at(1000 - i, i * 3000));
  const old = at(2, DAY, "closed");
  const near = at(999, 1500, "too_old");
  const all = [taken[0]!, near, ...taken.slice(1), old];
  expect(kindsOf(all).refused).toEqual([near, old]);
  expect(covered(all)).toEqual([taken[0]!, near, ...taken.slice(1)]);
  expect(covered([taken[0]!, near, old])).toEqual([taken[0]!, near, old]); // Neither kind is full, so nothing is missing.
});


it("says in the views of the keys what the webhooks do not get through", () => {
  const since = new Date(NOW).toISOString();
  expect(hookTrouble([{ off: false, failing_since: since }])).toEqual({ text: "1 webhook does not arrive", is: "warn" });
  expect(hookTrouble([{ off: true, failing_since: since }, { off: true, failing_since: since }, { off: false, failing_since: since }])).toEqual({ text: "1 webhook does not arrive, 2 webhooks turned off by us", is: "bad" });
  expect(hookTrouble([{ off: false, failing_since: null }, { off: true, failing_since: null }])).toBeUndefined();
  expect(hookTrouble(undefined)).toBeUndefined();
});

it("tells the overview of a webhook that fails, and the list of apps of a reward", () =>
  runInDurableObject(appObject(env, { id: "status-of-hooks", jurisdiction: "eu" }), async (app: AppObject) => {
    expect(app.status(room(100))).not.toHaveProperty("rewards");
    expect(app.status(room(100))).not.toHaveProperty("hooks");
    await app.saveSetup(setup.parse({ streaks: [{ key: "daily", title: "Daily", on: "play" }] }), room(1e9));
    await app.saveWebhook({ url: "https://game.example/hook", events: ["goal.done"], off: false }, room(1e9));
    expect(app.status(room(100))).toMatchObject({ rewards: true, hooks: [{ off: false, failing_since: null }] });
    app.store.all("UPDATE endpoint SET failing = ?, off = ?", NOW, NOW);
    expect(app.status(room(100)).hooks).toEqual([{ off: true, failing_since: new Date(NOW).toISOString() }]);
    await app.saveSetup(setup.parse({ streaks: [{ key: "daily", title: "Daily", on: "play", off: true }] }), room(1e9));
    expect(app.status(room(100))).not.toHaveProperty("rewards");
  }));
