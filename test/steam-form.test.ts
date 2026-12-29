import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardLine, GoalLine, SteamSync } from "../worker/contract";
import { board, goal } from "../worker/schemas";

/* Steam in the settings of an app, in the form of a board and in that of a goal: each state has its words, and the fields take what the server takes. */

let answers: Record<string, { data?: unknown; problem?: unknown }>;
let app: Record<string, any>;
const paths = vi.fn();
vi.mock("../src/api", async (original) => ({
  ...(await original<object>()),
  useData: (path: string | null) => (paths(path), { reload: async () => {}, ...(path ? answers[path] : {}) }),
}));
vi.mock("../src/app", () => ({ Words: ({ children }: { children: string }) => children, useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }) }));
vi.mock("../src/shell", () => ({ useMe: () => ({}), useStudio: () => ({}), useApps: () => ({}) }));
type Steam = {
  SteamPart: unknown; BoardSteam: unknown; GoalSteam: unknown; useTakeOff: (from: object, open: boolean, sends: (data: any) => boolean, closed?: boolean, goes?: "app" | "studio") => { ready: boolean; sent: object; question: unknown };
  wrongLeaderboard: (text: string, key: string, boards: Partial<BoardLine>[]) => string | undefined;
  namesOf: (names: string[], levels: number) => string[] | null;
  wrongApiName: (names: string[], at: number, levels: number, others: Partial<GoalLine>[]) => string | undefined;
};
const steam = (await Object.values(import.meta.glob("../src/steam.tsx"))[0]!()) as Steam;

const ON: SteamSync = { app_id: 480, choices: [480], state: "on", why: null, until: null, linked: 20, waiting: 0, failed: 0, too_large: 0, removing: 0, not_removed: 0, calls_today: 7 };
const OFF: SteamSync = { ...ON, app_id: null, state: "off", linked: 0 };
const LIST = "/api/apps/a1/steam/leaderboards";
beforeEach(() => {
  [app, answers] = [{ id: "a1", name: "Nest", status: "live", test_of: null, for_children: false, workspace: { id: "w", name: "Owl" }, may: { manage: true, clear: true }, boards: [{ key: "high", title: "High score", steam: 77 }] }, {}];
  paths.mockClear();
});
const draw = (of: unknown, props: object) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(of as never, props))).replaceAll("&#x27;", "'");
const part = (now: SteamSync, goals: Partial<GoalLine>[] = []) => draw(steam.SteamPart, { from: { data: now, reload: async () => {} }, goals });
const locked = (html: string) => html.match(/<input[^>]*role="switch"[^>]*>/)![0].includes("disabled");

describe("the part of the settings", () => {
  it("is off until somebody turns it on, and says what is in the way", () => {
    expect(part(OFF)).toMatch(/players who said yes/);
    expect(locked(part(OFF))).toBe(false);
    const none = part({ ...OFF, choices: [] });
    expect([none.includes('href="/app/s/w/settings/sign-in#steam"'), locked(none)]).toEqual([true, true]);
    app.for_children = true;
    expect(part(OFF)).toMatch(/made for children/);
    expect(locked(part(OFF))).toBe(true);
    app.for_children = false;
    app.test_of = { id: "live" };
    const test = part(OFF);
    expect([test.includes("test app"), test.includes('href="/app/live/settings/steam"'), test.includes('role="switch"')]).toEqual([true, true, false]);
  });

  it("says why it is paused, and what to do", () => {
    const refused = part({ ...ON, state: "paused", why: "steam_refused", until: "2030-01-01T00:00:00.000Z" });
    expect(refused).toMatch(/Steam refuses the key.*replace it in the studio's settings/);
    const slow = part({ ...ON, state: "paused", why: "steam_slow", until: "2030-01-01T00:00:00.000Z" });
    expect([slow.includes("goes on by itself"), slow.includes("replace it")]).toEqual([true, false]);
  });

  it("shows what goes there, and what did not arrive only when there is some", () => {
    const html = part(ON, [{ key: "wins", title: "Wins", steam: ["ACH_1", "ACH_2"] }, { key: "none", title: "None", steam: null }]);
    expect(html).toMatch(/1 board and 1 achievement go to Steam/);
    expect(html).toContain('href="/app/a1/rewards/goals/wins"');
    expect(html).not.toMatch(/didn't take|too large|didn't remove/);
    expect(part({ ...ON, failed: 1, too_large: 2, not_removed: 1 })).toMatch(/of 1 player\..*2 scores are too large.*didn't remove 1 score/);
    app.boards = [];
    expect(part(ON)).toMatch(/Nothing is picked yet/);
  });

  it("can be ended at once while the scores come off, and never says that Steam removed them", () => {
    const html = part({ ...ON, state: "leaving", linked: 0, removing: 3, until: "2030-01-01T00:00:00.000Z" });
    expect(html).toMatch(/asking Steam to remove them, and 3 scores are left.*Disconnect it now/);
    expect([locked(html), html.includes("Send everything again")]).toEqual([true, false]);
  });
});

it("asks about the scores only when some go there, or when that couldn't be read", () => {
  const ask = (from: object, open = true) => {
    let said: ReturnType<Steam["useTakeOff"]>;
    draw(() => ((said = steam.useTakeOff(from, open, ({ state }) => state !== "off")), null), {});
    return [said!.ready, said!.sent];
  };
  expect(ask({}, false)).toEqual([true, {}]);
  expect(ask({})).toEqual([false, {}]); // Still reading.
  expect(ask({ data: OFF })).toEqual([true, {}]);
  expect(ask({ data: ON })[0]).toBe(false); // No answer is chosen for the person.
  expect(ask({ problem: { code: "x", message: "x" } })[0]).toBe(false);
});

it("says that a deletion waits for Steam, and offers no yes while a backup is being loaded", () => {
  const ask = (closed: boolean, goes?: "app" | "studio") => draw(() => steam.useTakeOff({ data: ON }, true, () => true, closed, goes).question, {});
  expect(ask(false, "studio")).toMatch(/The studio closes now\. Its data is deleted once the scores are off Steam, within about 2 days/);
  expect(ask(false)).toMatch(/We keep the SteamIDs for that, for up to 2 days/);
  expect(ask(true, "studio")).toMatch(/Not while a backup is being loaded/);
});

describe("a board", () => {
  const field = (props: object = {}) => draw(steam.BoardSteam, { value: "77", onChange: () => {}, resets: false, game: false, has: { on: true, shows: true, known: true }, ...props });

  it("takes the numbers that the server takes, each for one board", () => {
    const base = { key: "a", title: "A", mode: "best", order: "high", period: "all" };
    for (const text of ["1", "4294967295", "0", "4294967296", "-1", "1.5", "daily"]) expect(steam.wrongLeaderboard(text, "a", []) === undefined, text).toBe(board.safeParse({ ...base, steam: Number(text) }).success);
    expect(steam.wrongLeaderboard(" ", "a", app.boards)).toBeUndefined();
    expect([steam.wrongLeaderboard("77", "a", app.boards), steam.wrongLeaderboard("77", "high", app.boards)]).toEqual([expect.stringContaining("High score"), undefined]);
  });

  it("names the leaderboard, or lets the person write the number when Steam gives no list", () => {
    answers[LIST] = { data: { leaderboards: [{ id: 77, name: "All-time" }] } };
    expect(field()).toMatch(/called <b class="long">All-time/);
    expect(field({ value: "78" })).toMatch(/Not in Steam's list/);
    answers[LIST] = { problem: { code: "steam_unavailable", message: "Steam gave no answer." } };
    const html = field();
    expect(html).toMatch(/Steam gave no answer\..*write the number yourself.*Ask Steam again/);
    expect(html).toContain('value="77"');
    answers[LIST] = { data: { leaderboards: [] } };
    expect(field({ value: "77" })).toMatch(/no leaderboard for this app yet/);
  });

  it("asks Steam only where the answer is of use", () => {
    const asked = (props: object) => (paths.mockClear(), field(props), paths.mock.calls.flat());
    expect(asked({})).toEqual([LIST]);
    expect(asked({ value: "" })).toEqual([null]); // Closed until somebody opens it.
    expect(asked({ resets: true })).toEqual([null]);
    expect(field({ resets: true })).toMatch(/never starts again.*stop going to Steam when you save/);
    app.may.manage = false;
    expect(asked({})).toEqual([null]);
    expect(field()).not.toContain("<input");
    expect(field({ has: { on: false, shows: false, known: false } })).toBe("");
  });
});

describe("a goal", () => {
  it("takes the names that the server takes", () => {
    const base = { key: "g", title: "G", steps: [{ on: "win", count: 10 }], levels: [1, 5, 10] };
    for (const names of [["A"], ["A", "B", "C"], ["A", "A"], ["A b"], ["ä"], ["a.b-c_1"], ["x".repeat(128)], ["x".repeat(129)]])
      expect(names.every((_, i) => !steam.wrongApiName(names, i, 3, [])), names.join()).toBe(goal.safeParse({ ...base, steam: steam.namesOf(names, 3) }).success);
  });

  it("goes by the place of a level, so none is left out in between", () => {
    expect([steam.namesOf(["", " "], 2), steam.namesOf([" A ", "B", "C"], 2), steam.namesOf(["A", "", ""], 3)]).toEqual([null, ["A", "B"], ["A"]]);
    expect([0, 1, 2].map((i) => !!steam.wrongApiName(["A", "", "C"], i, 3, []))).toEqual([false, true, false]);
    expect(steam.wrongApiName(["A"], 0, 1, [{ title: "Wins", steam: ["A"] }])).toMatch(/“Wins”/);
  });

  it("has a field for each level, and none for a goal of a team", () => {
    const has = { on: true, shows: true, known: true };
    const fields = (props: object) => draw(steam.GoalSteam, { names: [], onChange: () => {}, counts: [1, 1000], alone: true, others: [], has, ...props }).match(/<input/g)?.length ?? 0;
    expect([fields({}), fields({ counts: null }), fields({ alone: false }), fields({ counts: [] })]).toEqual([2, 1, 0, 0]);
    app.may.manage = false;
    expect(fields({ names: ["A"] })).toBe(0);
  });
});
