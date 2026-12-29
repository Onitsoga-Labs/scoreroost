import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { opensByCountry, platformsFor } from "../worker/app-object/platforms";
import type { Store } from "../worker/app-object/store";
import { clean } from "../worker/app-object/clean";
import { noteSource } from "../worker/app-object/sources";
import { type Actor, createTestApp } from "../worker/apps";
import { backUp, restoreApp } from "../worker/backup";
import type { PlayerList, PlayersFound, SourceStats, Stats } from "../worker/contract";
import { PLATFORMS, STORES, partsOf, sourceOf } from "../worker/listing-words";
import { saveProfile } from "../worker/profile";
import { event, gameScores, lookChange, playersPage, profile, publicOpen, serverOpen, source, statsPart } from "../worker/schemas";
import { Person, api, liveApp, madeStudio, secretFor, studioOf, worker } from "./agent";
import { room } from "./room";

/* Where players play: worker/app-object/sources.ts. */

const GAME = "https://game.example";
/** A Wednesday, far ahead, or the real alarm would run in the middle of a test. */
const NOON = "2041-05-15T12:00:00Z";
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterAll(() => vi.useRealTimers());
const at = (time: string) => vi.setSystemTime(Date.parse(time));

async function newApp(workspace: string, by?: Actor) {
  at(NOON);
  const actor: Actor = by ?? { user: `owner of ${workspace}`, workspace, role: "owner" };
  if (!by) await madeStudio(workspace);
  return { ...(await liveApp(actor, { origins: [GAME] })), actor };
}
type Made = Awaited<ReturnType<typeof newApp>>;

let keys = 0;
const v1 = async ({ secret }: Pick<Made, "secret">, method: string, path: string, body?: object, key = `k-${++keys}`) => {
  const res = await worker(`${env.AUTH_ORIGIN}/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, "Idempotency-Key": key }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
};
const game = async ({ key }: Made, path: string, body?: object, bearer?: string) => {
  const res = await worker(`${env.AUTH_ORIGIN}/v1/public/${key}${path}`, { method: "POST", headers: { Origin: GAME, "Idempotency-Key": `g-${++keys}`, ...(bearer && { Authorization: `Bearer ${bearer}` }) }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
};
const sent = (from?: string) => (from ? { platform: partsOf(from).platform, ...(partsOf(from).store && { store: partsOf(from).store }) } : {});
/** A player does something now, on a source or without one. */
const plays = async (made: Made, player: string, from?: string, action = "go") => {
  const said = await v1(made, "POST", "/events", { player, occurred_at: new Date().toISOString(), actions: [{ name: action }], ...sent(from) });
  expect(said).toMatchObject({ status: 200, body: { duplicate: false } });
};
const read = async (made: Made, days = 30) => (await v1(made, "GET", `/stats?days=${days}`)).body as Stats;
const readOf = async (made: Made, from: string, days = 30) => (await v1(made, "GET", `/stats?days=${days}&source=${encodeURIComponent(from)}`)).body as SourceStats;
const inside = <T>({ app }: Pick<Made, "app">, run: (store: Store) => T) => runInDurableObject(appObject(env, app), ({ store }) => run(store) as any) as Promise<T>;
const rowsOf = (made: Pick<Made, "app">) =>
  inside(made, (store) => store.all("SELECT external_id AS player, source, first_day, player_source.last_day FROM player_source JOIN player ON number = player ORDER BY 1, 2").map((row) => Object.values(row)));
const daysOf = (made: Pick<Made, "app">) => inside(made, (store) => store.all("SELECT day, source, players, new_players, week_players, month_players, actions_json FROM source_day ORDER BY day, source").map((row) => Object.values(row)));

describe("the numbers by source", () => {
  it("count a player on two sources in both, and once in the total", async () => {
    const made = await newApp("two");
    await plays(made, "ann", "ios");
    await plays(made, "ann", "windows/steam");
    await plays(made, "bob", "ios");
    await plays(made, "cat");
    const said = await read(made);
    expect(said.active).toMatchObject({ today: 3, week: 3, month: 3 });
    expect(said.span).toMatchObject({ new: 3, returning: 0 });
    // Ann's first event ever came from iOS, so she is new there only.
    expect(said.sources).toEqual([
      { source: "ios", platform: "ios", store: null, active: { today: 2, week: 2, month: 2 }, new: 2, returning: 0, opens: null },
      { source: "windows/steam", platform: "windows", store: "steam", active: { today: 1, week: 1, month: 1 }, new: 0, returning: 0, opens: null },
    ]);
  });

  it("let nobody return on the day of their first event ever, whatever that one named", async () => {
    const made = await newApp("first day");
    at("2041-05-08T10:00:00Z");
    await plays(made, "old");
    at("2041-05-14T10:00:00Z");
    await v1(made, "PUT", "/players/ann", { look: { hat: 1 }, occurred_at: new Date().toISOString() }); // Known a day before, and no event.
    at(NOON);
    await v1(made, "POST", "/events", { player: "late", occurred_at: "2041-05-09T12:00:00Z", actions: [{ name: "go" }] }); // Their first one, and it came late.
    for (const player of ["old", "ann", "new", "late"]) await plays(made, player);
    for (const player of ["old", "ann", "new", "late"]) for (const from of ["ios", "web"]) await plays(made, player, from);
    expect((await read(made)).span).toMatchObject({ new: 4, returning: 1 });
    expect((await read(made)).sources.map(({ source, active, new: fresh, returning }) => [source, active.today, fresh, returning])).toEqual([["ios", 4, 0, 1], ["web", 4, 0, 1]]);
    expect(await readOf(made, "ios", 1)).toMatchObject({ days: [{ active: 4, new: 0, returning: 1 }], span: { new: 0, returning: 1 } });
    at("2041-05-16T12:00:00Z");
    await plays(made, "ann", "ios");
    expect((await readOf(made, "ios", 1)).span).toMatchObject({ new: 0, returning: 1 });
  });

  it("say who is new and who comes back, and what was done, for one source", async () => {
    const made = await newApp("one source");
    at("2041-05-13T10:00:00Z");
    await plays(made, "ann", "ios");
    await plays(made, "old", "ios", "win");
    at("2041-05-14T10:00:00Z");
    await plays(made, "ann", "ios", "win");
    await plays(made, "new", "android");
    const said = await readOf(made, "ios", 3);
    expect(said).toMatchObject({
      source: "ios",
      days: [{ day: "2041-05-12", active: 0, new: 0, returning: 0, opens: null }, { day: "2041-05-13", active: 2, new: 2, returning: 0, opens: null }, { day: "2041-05-14", active: 1, new: 0, returning: 1, opens: null }],
      active: { today: 1, yesterday: 2, week: 2, month: 2 },
      span: { new: 2, returning: 1, opens: null },
      before: { new: 0, returning: 0 },
      actions: [{ action: "win", times: 2, amount: 2, by_day: [0, 1, 1] }, { action: "go", times: 1, amount: 1, by_day: [0, 1, 0] }],
      actions_from: null,
    });
    // What isn't kept by source is not there, so nobody takes it for a zero. The list to choose from is.
    for (const name of ["countries", "other_countries", "platforms", "goals", "visitors_month"]) expect(said).not.toHaveProperty(name);
    expect(said.days[0]).not.toHaveProperty("visitors");
    expect(said.sources.map(({ source }) => source)).toEqual(["ios", "android"]);
    expect(await readOf(made, "xbox")).toMatchObject({ span: { new: 0, returning: 0 }, active: { month: 0 }, actions: [] });
  });

  it("leave out a source with nothing in the days that were asked for", async () => {
    const made = await newApp("span");
    at("2041-05-13T10:00:00Z");
    await plays(made, "ann", "ios");
    at("2041-05-15T10:00:00Z");
    await plays(made, "ann", "web");
    expect((await read(made, 1)).sources.map(({ source }) => source)).toEqual(["web"]);
    expect((await read(made, 3)).sources.map(({ source }) => source)).toEqual(["ios", "web"]);
  });

  it("count a player once a week and once a month there, across both ends", async () => {
    const made = await newApp("ends");
    at("2041-04-29T10:00:00Z"); // The Monday of a week with two months.
    await plays(made, "ann", "ios");
    at("2041-05-01T10:00:00Z");
    await plays(made, "ann", "ios");
    await plays(made, "ann", "web"); // Her first day there, but not her first event.
    at("2041-05-06T10:00:00Z"); // The next Monday.
    await plays(made, "ann", "ios");
    expect((await daysOf(made)).map((row) => row.slice(0, 6))).toEqual([
      ["2041-04-29", "ios", 1, 1, 1, 1],
      ["2041-05-01", "ios", 1, 0, 0, 1],
      ["2041-05-01", "web", 1, 0, 1, 1],
      ["2041-05-06", "ios", 1, 0, 1, 0],
    ]);
    expect((await readOf(made, "ios")).active).toEqual({ today: 1, yesterday: 0, week: 1, week_before: 1, month: 1, month_before: 0 }); // April had her on the 29th, after the sixth.
  });

  it("say how many came back to a source, by their first day there", async () => {
    const made = await newApp("back");
    at("2041-04-15T10:00:00Z");
    for (const [player, from] of [["ann", "ios"], ["bob", "ios"], ["cat", "web"]] as const) await plays(made, player, from);
    at("2041-04-30T10:00:00Z");
    await plays(made, "ann", "ios");
    await plays(made, "bob", "web"); // He came back to the game, and not to iOS.
    at(NOON);
    const week = ({ weeks }: Pick<Stats, "weeks">) => weeks.find((one) => one.week === "2041-04-15");
    expect(week(await readOf(made, "ios"))).toEqual({ week: "2041-04-15", joined: 2, after_7: 1, after_30: null });
    expect(week(await read(made))).toEqual({ week: "2041-04-15", joined: 3, after_7: 2, after_30: null });
  });

  it("count the weeks from the first event there, and not from a look", async () => {
    const made = await newApp("looked");
    at("2041-04-15T10:00:00Z");
    await v1(made, "PUT", "/players/ann", { platform: "ios", occurred_at: new Date().toISOString() });
    await plays(made, "bob");
    await v1(made, "PUT", "/players/bob", { platform: "ios", occurred_at: new Date().toISOString() });
    at("2041-05-10T10:00:00Z");
    for (const player of ["ann", "bob"]) await plays(made, player, "ios");
    expect(await rowsOf(made)).toEqual([["ann", "ios", "2041-05-10", "2041-05-10"], ["bob", "ios", "2041-05-10", "2041-05-10"]]);
    expect((await readOf(made, "ios")).weeks.filter(({ joined }) => joined)).toEqual([{ week: "2041-05-06", joined: 2, after_7: null, after_30: null }]);
  });

  it("write 3 rows at most for the first event there, 2 for the first of a later day, and 1 for each event with an action after it", async () => {
    const made = await newApp("rows");
    const cost = async (from: string | undefined, actions = true) => {
      const rows = () => inside(made, (store) => store.today(store.now()).rows_written);
      const before = await rows();
      const body = { player: "ann", occurred_at: new Date().toISOString(), ...(actions ? { actions: [{ name: "go" }] } : { scores: [{ board: "b", score: 1 }] }), ...sent(from) };
      expect((await v1(made, "POST", "/events", body)).status).toBe(200);
      return (await rows()) - before;
    };
    await v1(made, "POST", "/boards", { boards: [{ key: "b", title: "B", mode: "best" }] });
    for (const actions of [true, false]) await cost(undefined, actions); // The player and their entry are there.
    const [plain, score] = [await cost(undefined), await cost(undefined, false)];
    expect((await cost("ios")) - plain).toBe(3); // The player's row with its index, and the counts of the day.
    expect((await cost("ios")) - plain).toBe(1); // The action.
    expect((await cost("ios", false)) - score).toBe(0); // A score has nothing to count here.
    expect(await daysOf(made)).toEqual([["2041-05-15", "ios", 1, 0, 1, 1, '[["go",2,2]]']]);
    at("2041-05-16T12:00:00Z");
    const next = await cost(undefined);
    await inside(made, (store) => void store.all("UPDATE player SET last_day = '2041-05-15'"));
    expect((await cost("ios")) - next).toBe(2); // No index line on a later day.
  });

  it("count each action once, also from a batch, and nothing twice for an event that is sent again", async () => {
    const made = await newApp("batch");
    const line = { key: "same", player: "ann", occurred_at: NOON, actions: [{ name: "win", amount: 3 }], platform: "windows", store: "steam" };
    const { body } = await v1(made, "POST", "/events/batch", { events: [line, line, { ...line, key: "bad", platform: undefined }, { ...line, key: "other", store: undefined }] });
    expect(body.results).toMatchObject([{ duplicate: false }, { duplicate: true }, { error: "bad_request", issues: [{ field: "store", message: "Send `platform` with `store`." }] }, { duplicate: false }]);
    expect(await daysOf(made)).toEqual([["2041-05-15", "windows", 1, 0, 1, 1, '[["win",1,3]]'], ["2041-05-15", "windows/steam", 1, 1, 1, 1, '[["win",1,3]]']]);
  });

  it("take an open with its store, and the shares for players stay those of the platform", async () => {
    const made = await newApp("opens");
    expect((await v1(made, "POST", "/opens", { platform: "windows", store: "steam", country: "PT" })).status).toBe(204);
    expect((await v1(made, "POST", "/opens", { platform: "windows", store: "epic", country: "PT" })).status).toBe(204);
    expect((await v1(made, "POST", "/opens", {})).status).toBe(204);
    expect((await game(made, "/opens?platform=windows&store=steam")).status).toBe(204);
    expect((await game(made, "/opens?store=steam")).status).toBe(400);
    await plays(made, "ann", "ios");
    const said = await read(made);
    expect(said.span.opens).toBe(4);
    expect(said.platforms).toEqual([{ platform: "windows", opens: 3 }, { platform: "other", opens: 1 }]);
    expect(said.sources.map(({ source, opens }) => [source, opens])).toEqual([["ios", 0], ["windows/steam", 2], ["other", 1], ["windows/epic", 1]]);
    expect((await readOf(made, "windows/steam")).span).toEqual({ new: 0, returning: 0, opens: 2 });

    const shares = () => inside(made, (store) => platformsFor(opensByCountry(store, store.now()), "PT"));
    await inside(made, (store) => void store.all("DELETE FROM open_day"));
    await inside(made, (store) => void store.all("INSERT INTO open_day VALUES ('2041-05-15', 'PT', 'windows', 60), ('2041-05-15', 'PT', 'ios', 60)"));
    const before = await shares();
    expect(before).toMatchObject({ everywhere: [{ platform: "ios", percent: 50 }, { platform: "windows", percent: 50 }], in_country: [{ percent: 50 }, { percent: 50 }] });
    // The same opens from stores that are each below 5%.
    await inside(made, (store) => {
      store.all("DELETE FROM open_day WHERE platform = 'windows'");
      for (const [i, from] of Object.keys(STORES).slice(0, 15).entries()) store.all("INSERT INTO open_day VALUES ('2041-05-15', 'PT', ?, 4)", `windows/${from}${i > 14 ? i : ""}`);
    });
    expect(await shares()).toEqual(before);
  });
});

describe("what is kept of a player", () => {
  it("goes together when two become one: the first day of both, and the last", async () => {
    const made = await newApp("merge");
    at("2041-05-10T10:00:00Z");
    await plays(made, "guest", "ios");
    await plays(made, "ann", "web");
    at("2041-05-12T10:00:00Z");
    await plays(made, "ann", "ios");
    at("2041-05-14T10:00:00Z");
    await plays(made, "guest", "web");
    await v1(made, "PUT", "/players/guest", { platform: "xbox", occurred_at: new Date().toISOString() });
    await v1(made, "PUT", "/players/ann", { platform: "xbox", occurred_at: new Date().toISOString() });
    const counts = await daysOf(made);
    expect((await v1(made, "POST", "/players/ann/merge", { guest: "guest", any: true })).status).toBe(200);
    expect(await rowsOf(made)).toEqual([["ann", "ios", "2041-05-10", "2041-05-12"], ["ann", "web", "2041-05-10", "2041-05-14"], ["ann", "xbox", "2041-05-14", null]]);
    expect(await daysOf(made)).toEqual(counts);
  });

  it("takes the day of an event over that of a look when two become one", async () => {
    const made = await newApp("merge looks");
    at("2041-05-10T10:00:00Z");
    for (const [player, platform] of [["guest", "ios"], ["ann", "web"]]) await v1(made, "PUT", `/players/${player}`, { platform, occurred_at: new Date().toISOString() });
    at("2041-05-12T10:00:00Z");
    await plays(made, "ann", "ios");
    await plays(made, "guest", "web");
    expect((await v1(made, "POST", "/players/ann/merge", { guest: "guest", any: true })).status).toBe(200);
    expect(await rowsOf(made)).toEqual([["ann", "ios", "2041-05-12", "2041-05-12"], ["ann", "web", "2041-05-12", "2041-05-12"]]);
  });

  it("goes with the player, and the counts stay and name nobody", async () => {
    const made = await newApp("gone");
    await plays(made, "leaves", "ios");
    const before = await read(made);
    expect((await v1(made, "DELETE", `/players/leaves?occurred_at=${new Date().toISOString()}`)).status).toBe(200);
    expect(await rowsOf(made)).toEqual([]);
    expect(await inside(made, (store) => store.all("SELECT * FROM player_source"))).toEqual([]);
    const after = await read(made);
    expect(after.sources).toEqual(before.sources);
    expect(JSON.stringify([after, await daysOf(made)])).not.toContain("leaves");
    expect((await v1(made, "POST", "/events", { player: "leaves", occurred_at: "2041-05-15T11:00:00Z", actions: [{ name: "go" }], platform: "ios" })).body.error).toBe("deleted");
    expect(await rowsOf(made)).toEqual([]);
  });

  it("is in the copy of that player and nowhere else: not in the log, in a list of players of a board or in an answer to the game", async () => {
    const made = await newApp("copy");
    await v1(made, "POST", "/boards", { boards: [{ key: "b", title: "B", mode: "best", public: true }] });
    await v1(made, "POST", "/events", { player: "ann", occurred_at: NOON, scores: [{ board: "b", score: 3 }], platform: "windows", store: "steam" });
    await v1(made, "PUT", "/players/ann", { platform: "ios", occurred_at: NOON });
    const { body } = await v1(made, "GET", "/players/ann");
    expect(body.sources).toEqual([
      { source: "windows/steam", platform: "windows", store: "steam", first_day: "2041-05-15", last_day: "2041-05-15" },
      { source: "ios", platform: "ios", store: null, first_day: "2041-05-15", last_day: null },
    ]);
    expect(JSON.stringify(body.events)).not.toMatch(/steam|windows/);
    const board = await worker(`${env.AUTH_ORIGIN}/v1/public/${made.key}/boards/b/view`, { headers: { Origin: GAME } });
    const others = [await board.text(), (await v1(made, "GET", "/boards/b/view?player=ann")).body, (await v1(made, "GET", "/players/ann/places")).body, (await v1(made, "GET", "/players/ann/progress")).body, await inside(made, (store) => store.all("SELECT event_json FROM event_log"))];
    expect(JSON.stringify(others)).toContain("board");
    expect(JSON.stringify(others)).not.toMatch(/steam|windows|"ios"/);
    await plays(made, "bob");
    expect((await v1(made, "GET", "/players/bob")).body).not.toHaveProperty("sources");
  });

  it("comes back with the nightly copy, and the higher counts stand", async () => {
    const made = await newApp("restored");
    at("2041-05-14T10:00:00Z");
    await plays(made, "ann", "windows/steam");
    at(NOON);
    await plays(made, "ann", "windows/steam");
    await v1(made, "PUT", "/players/bob", { platform: "ios", occurred_at: NOON });
    const rows = await rowsOf(made);
    await backUp(env, Date.now());
    await plays(made, "cat", "windows/steam", "win"); // After the copy.
    const counts = await daysOf(made);
    await restoreApp(env, made.app, "2041-05-15");
    expect(await rowsOf(made)).toEqual(rows);
    expect(await daysOf(made)).toEqual(counts);
    // And when the counts of now are lost.
    await inside(made, (store) => void store.all("DELETE FROM source_day"));
    await restoreApp(env, made.app, "2041-05-15");
    expect((await daysOf(made)).map((row) => row.slice(0, 3))).toEqual([["2041-05-14", "windows/steam", 1], ["2041-05-15", "windows/steam", 1]]);
  });

  it("leaves an export in pieces, also two years of many stores and actions", async () => {
    const made = await newApp("large");
    const names = Object.keys(STORES);
    const actions = JSON.stringify(Array.from({ length: 100 }, (_, i) => [`an_action_with_a_long_name_${i}`, 123456, 123456789]));
    await inside(made, (store) =>
      store.all(
        "WITH RECURSIVE n (i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 759) INSERT INTO source_day SELECT date('2041-05-15', -i || ' days'), 'web/' || value, 1, 0, 0, 0, 0, ? FROM n, json_each(?)",
        actions,
        JSON.stringify(names),
      ).length,
    );
    const object = appObject(env, made.app);
    let [lines, bytes, next] = [0, 0, null as string | null];
    do {
      const part = await object.exportPart(next, true);
      lines += part.lines.filter((line) => line.startsWith('{"source_day":')).length;
      bytes = Math.max(bytes, part.lines.join("").length);
      next = part.next;
    } while (next !== null);
    expect(lines).toBe(760 * names.length);
    expect(bytes).toBeLessThan(8 * 1024 * 1024);
  });

  it("gets nothing new while the player is only kept, and a look says where without a day", async () => {
    const made = await newApp("kept");
    await v1(made, "PUT", "/players/ann", { platform: "ios", occurred_at: NOON });
    expect(await rowsOf(made)).toEqual([["ann", "ios", "2041-05-15", null]]);
    expect((await read(made)).sources).toEqual([]); // That was no activity.
    expect((await v1(made, "PUT", "/players/ann/restricted", { on: true })).status).toBe(200);
    expect((await v1(made, "POST", "/events", { player: "ann", occurred_at: NOON, actions: [{ name: "go" }], platform: "web" })).body.error).toBe("player_restricted");
    expect((await v1(made, "PUT", "/players/ann", { platform: "web", occurred_at: NOON })).body.error).toBe("player_restricted");
    // To take a name away stays possible, and says nothing else about them.
    expect((await v1(made, "PUT", "/players/ann", { name: null, platform: "web", occurred_at: NOON })).body).toMatchObject({ ok: true });
    expect(await rowsOf(made)).toEqual([["ann", "ios", "2041-05-15", null]]);
    expect(await daysOf(made)).toEqual([]);
    expect((await v1(made, "PUT", "/players/ann/restricted", { on: false })).status).toBe(200);
    await plays(made, "ann", "ios");
    expect((await read(made)).sources).toMatchObject([{ source: "ios", new: 1, returning: 0 }]);
  });

  it("comes from a game too, whose actions are in no count of the day", async () => {
    const made = await newApp("game");
    await v1(made, "POST", "/setup", { boards: [{ key: "g", title: "G", mode: "best", run_code: true, unchecked: true, least_seconds: 1, most: 1000 }], streaks: [{ key: "days", title: "Days", on: "round", unchecked: true }] });
    const { player, secret } = (await game(made, "/players", {})).body;
    expect((await game(made, "/events", { actions: [{ name: "round" }], platform: "web", store: "poki" }, secret)).status).toBe(200);
    expect((await game(made, "/events", { actions: [{ name: "round" }], store: "poki" }, secret)).status).toBe(400);
    expect(await rowsOf(made)).toEqual([[player, "web/poki", "2041-05-15", "2041-05-15"]]);
    expect(await daysOf(made)).toEqual([["2041-05-15", "web/poki", 1, 1, 1, 1, "[]"]]);
    expect((await read(made)).actions).toEqual([]);
  });

  it("is empty after a reset of a test app, and its counts stay as the usage does", async () => {
    const made = await newApp("reset");
    const app = (await createTestApp(env, made.actor, made.app)) as Made["app"];
    const object = appObject(env, app);
    await runInDurableObject(object, ({ store }) => store.change(store.now(), () => store.all("INSERT INTO player (number, external_id, handle, created) VALUES (1, 'ann', 'h', 0)")));
    await runInDurableObject(object, ({ store }) => {
      store.all("INSERT INTO player_source VALUES (1, 'ios', '2041-05-15', '2041-05-15')");
      store.all("INSERT INTO source_day VALUES ('2041-05-15', 'ios', 1, 1, 1, 1, 1, '[]')");
    });
    await object.resetClock(room(1000));
    expect(await rowsOf({ app })).toEqual([]);
    expect(await daysOf({ app })).toHaveLength(1);
  });
});

describe("an app made for children", () => {
  it("stores no platform of a player, whoever sends it, and counts the rest", async () => {
    const made = await newApp("young");
    await v1(made, "POST", "/boards", { boards: [{ key: "b", title: "B", mode: "best" }] });
    await plays(made, "before", "ios");
    await backUp(env, Date.now());
    const mark = (for_children: boolean) => v1(made, "PUT", "/profile", { type: "game", name: "Nest", for_children });
    expect((await mark(false)).status).toBe(200);
    expect(await rowsOf(made)).toHaveLength(1);
    expect((await mark(true)).status).toBe(200);
    expect(await rowsOf(made)).toEqual([]); // What was there goes at once.
    const [counts, scored] = [await daysOf(made), { player: "ann", occurred_at: NOON, scores: [{ board: "b", score: 3 }], platform: "ios", store: "app_store" }];
    expect((await v1(made, "POST", "/events", scored)).body).toMatchObject({ scores: [{ result: "counted" }] });
    expect((await v1(made, "POST", "/events/batch", { events: [{ ...scored, key: "b" }] })).body.results).toMatchObject([{ scores: [{ result: "kept" }] }]);
    expect((await v1(made, "PUT", "/players/ann", { platform: "ios", look: { hat: 1 }, occurred_at: NOON })).body).toEqual({ ok: true });
    expect([await rowsOf(made), await daysOf(made)]).toEqual([[], counts]);
    // An older copy brings none back.
    await restoreApp(env, made.app, "2041-05-15");
    expect((await v1(made, "GET", "/players/before")).status).toBe(200);
    expect(await rowsOf(made)).toEqual([]);
    expect((await mark(false)).status).toBe(200);
    await plays(made, "ann", "ios");
    expect(await rowsOf(made)).toHaveLength(1);
  });

  /** The profile, as each way to save it does. `rows`: what the app may write today. */
  const profileOf = (made: Made, for_children: boolean, rows?: number) =>
    saveProfile(env, made.actor, rows === undefined ? made.app : { ...made.app, room: { ...made.app.room, rows } }, profile.parse({ type: "game", name: "Nest", for_children }) as never);

  it("stores none for a call that came in before the profile said so", async () => {
    const made = await newApp("young race");
    // Its body is still on the way when the profile is saved.
    let end = () => {};
    const body = new ReadableStream({
      start(to) {
        const text = new TextEncoder().encode(JSON.stringify({ player: "kid", occurred_at: NOON, actions: [{ name: "go" }], platform: "ios" }));
        to.enqueue(text.slice(0, 10));
        end = () => (to.enqueue(text.slice(10)), to.close());
      },
    });
    const late = worker(`${env.AUTH_ORIGIN}/v1/events`, { method: "POST", headers: { Authorization: `Bearer ${made.secret}`, "Idempotency-Key": "late" }, body, duplex: "half" } as RequestInit);
    await scheduler.wait(200);
    await profileOf(made, true);
    end();
    expect((await late).status).toBe(200);
    // A look, which has a check of its own.
    await inside(made, (store) => store.change(store.now(), () => noteSource(store, 1, "web", store.now())));
    expect([await rowsOf(made), await daysOf(made)]).toEqual([[], []]);
  });

  it("hides the rows at once, and deletes them with half of the day's rows at most, also after a no", async () => {
    const made = await newApp("young large");
    await plays(made, "ann", "ios");
    await inside(made, (store) => store.all("WITH RECURSIVE n (i) AS (SELECT 2 UNION ALL SELECT i + 1 FROM n WHERE i < 300) INSERT INTO player_source SELECT -i, 'ios', '2041-05-15', NULL FROM n"));
    const left = () => inside(made, (store) => store.all<{ n: number }>("SELECT count(*) AS n FROM player_source")[0]!.n);
    const written = () => inside(made, (store) => store.today(store.now()).rows_written);
    const object = appObject(env, made.app);
    const seen = async () => {
      const { players, sources, counts } = await object.players(50, undefined, "ios");
      return [players.length, sources, counts!.total, (await object.players(50)).players[0]!.sources, (await v1(made, "GET", "/players/ann")).body.sources, (await object.exportPart(null, true)).lines.some((line) => line.includes("sources_of")), (await object.sourceStats(30, "ios")).weeks.some(({ joined }) => joined)];
    };
    expect(await seen()).toEqual([1, [partsOf("ios")], 1, expect.any(Array), expect.any(Array), true, true]);
    const before = await written();
    await profileOf(made, true, before * 2 + 200);
    const first = await left();
    expect(first).toBeGreaterThan(240);
    expect(first).toBeLessThan(300);
    expect((await written()) - before).toBeLessThanOrEqual(101);
    expect(await seen()).toEqual([0, [], 0, undefined, undefined, false, false]);
    // The profile takes it back while some are left. None of those shows again, and nothing new is stored beside them.
    await profileOf(made, false, 0);
    await plays(made, "bob", "web");
    expect([await left(), await seen()]).toEqual([first, [0, [], 0, undefined, undefined, false, false]]);
    // The clean-up of each day goes on with it.
    const clear = (rows: number) => inside(made, (store) => (store.all("UPDATE meta SET cleaned = NULL"), clean(store, store.now(), null, rows)));
    await clear((await written()) * 2 + 100);
    expect(await left()).toBeLessThan(first);
    expect(await left()).toBeGreaterThan(0);
    await clear(1e6);
    expect(await left()).toBe(0);
    await plays(made, "bob", "web");
    expect((await object.players(50)).sources).toEqual([partsOf("web")]);
  });

  it("holds for its test app too, and until the profile says no", async () => {
    const made = await newApp("young test");
    const app = (await createTestApp(env, made.actor, made.app)) as Made["app"];
    const test = { app, secret: await secretFor(made.actor, app) };
    await plays(test as Made, "tester", "ios");
    await profileOf(made, true);
    expect(await rowsOf(test)).toEqual([]);
    const note = () => inside(test, (store) => store.change(store.now(), () => noteSource(store, 1, "web", store.now())));
    await note();
    expect(await rowsOf(test)).toEqual([]);
    // Everything goes before a restore loads, and the mark does not.
    await appObject(env, app).wipe();
    await inside(test, (store) => store.change(store.now(), () => store.all("INSERT INTO player (number, external_id, handle, created) VALUES (1, 'ann', 'h', 0)")));
    await note();
    expect(await rowsOf(test)).toEqual([]);
    await profileOf(made, false);
    await note();
    expect(await rowsOf(test)).toEqual([["ann", "web", "2041-05-15", null]]);
  });

  it("takes none from a game either", async () => {
    const made = await newApp("young game");
    await v1(made, "POST", "/setup", { streaks: [{ key: "days", title: "Days", on: "round", unchecked: true }] });
    const { secret } = (await game(made, "/players", {})).body;
    // The setup can't have such a streak there, so the mark goes in behind its back.
    await env.DB.prepare("INSERT INTO profile (app, words, created, changed) VALUES (?, '{\"for_children\":true}', 0, 0)").bind(made.app.id).run();
    expect((await game(made, "/events", { actions: [{ name: "round" }], platform: "web" }, secret)).status).toBe(200);
    expect(await rowsOf(made)).toEqual([]);
  });
});

describe("the lists of players", () => {
  it("say where each one plays, and show those of one source only", async () => {
    const owner = new Person("sources@example.com");
    await owner.signIn();
    const user = await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(owner.email).first<string>("id");
    const made = await newApp("lists", await studioOf(env.DB, user!));
    const page = (path: string, body?: object) => api(`/api/apps/${made.app.id}`)(owner, body ? "POST" : "GET", path, body);
    expect((await v1(made, "POST", "/setup", { counters: [{ key: "keys", title: "Keys" }], segments: [{ key: "all", title: "All", when: ["player.days_known", ">=", 0] }, { key: "none", title: "None", when: ["player.days_known", "<", 0] }] })).status).toBe(200);
    for (const [player, from] of [["ann", "ios"], ["bob", "web"], ["cat", "ios"], ["dan", undefined], ["eve", "windows/steam"], ["ann", "web"], ["fay", "ios"]] as const) await plays(made, player, from);
    const ids = ({ body }: { body: PlayerList | PlayersFound }) => body.players.map(({ player }) => player);

    const all = await page("/players");
    expect(ids(all)).toEqual(["fay", "eve", "dan", "cat", "bob", "ann"]);
    expect((all.body as PlayerList).players.at(-1)!.sources?.map(({ source }) => source)).toEqual(["ios", "web"]);
    expect((all.body as PlayerList).players[2]).not.toHaveProperty("sources");
    for (const list of ["/players", "/segments/all/players"]) {
      expect(ids(await page(`${list}?source=ios`)), list).toEqual(["fay", "cat", "ann"]);
      expect(ids(await page(`${list}?source=windows/steam`)), list).toEqual(["eve"]);
      expect(ids(await page(`${list}?source=windows`)), list).toEqual([]); // Another source than that of Steam.
      const first = await page(`${list}?source=ios&limit=2`);
      expect(ids(first), list).toEqual(["fay", "cat"]);
      expect(ids(await page(`${list}?source=ios&limit=2&from=${first.body.next}`)), list).toEqual(["ann"]);
      for (const wrong of ["amiga", "ios/", "steam", "windows/steam/x", ""]) expect((await page(`${list}?source=${wrong}`)).status, wrong).toBe(400);
    }
    expect((await page("/players?source=ios")).body.counts).toEqual({ total: 3, new_today: 3, signed_in: 0, not_signed_in: 3 });
    expect(all.body.counts).toEqual({ total: 6, new_today: 6, signed_in: 0, not_signed_in: 6 });
    // The filter comes with the first page, also with what only a look named, and not with a further one.
    await v1(made, "PUT", "/players/dan", { platform: "xbox", occurred_at: NOON });
    for (const list of ["/players", "/players?source=ios", "/segments/all/players", "/segments/none/players"]) expect((await page(list)).body.sources, list).toEqual(["ios", "web", "windows/steam", "xbox"].map(partsOf));
    for (const list of ["/players?from=3", "/segments/all/players?from=3", "/players?played=today"]) expect((await page(list)).body, list).not.toHaveProperty("sources");
    expect((await page("/players?played=today&source=ios")).status).toBe(400);
    expect(ids(await page("/segments/none/players?source=ios"))).toEqual([]);
    expect((await page("/segments/all/find", { player: "eve" })).body.players).toMatchObject([{ player: "eve", sources: [{ source: "windows/steam", platform: "windows", store: "steam" }] }]);
    expect((await page("/players/find", { player: "eve" })).body).toMatchObject({ player: "eve", sources: [{ source: "windows/steam" }] });
    expect((await page("/stats?days=7&source=ios")).body).toMatchObject({ source: "ios", span: { new: 3 } });
    expect((await page("/stats?days=7")).body).not.toHaveProperty("source");
  });
});

it("takes only what is on the two lists, and no store without a platform", () => {
  const says = (at: { safeParse(sent: unknown): { success: boolean } }, more: object) => (sent: object) => at.safeParse({ ...more, ...sent }).success;
  const calls = {
    event: says(event, { player: "a", occurred_at: NOON, actions: [{ name: "go" }] }),
    look: says(lookChange, { occurred_at: NOON, look: { hat: 1 } }),
    game: says(gameScores, { actions: [{ name: "go" }] }),
    open: says(publicOpen, {}),
    server: says(serverOpen, {}),
  };
  for (const [name, takes] of Object.entries(calls)) {
    for (const platform of [...Object.keys(PLATFORMS), "other"]) expect(takes({ platform }), `${name} ${platform}`).toBe(true);
    for (const store of Object.keys(STORES)) expect(takes({ platform: "web", store }), `${name} ${store}`).toBe(true);
    for (const wrong of [{ store: "steam" }, { platform: "amiga" }, { platform: "web", store: "my shop" }, { platform: "ios/app_store" }, { platform: null }, { platform: "" }, { source: "ios" }]) expect(takes(wrong), `${name} ${JSON.stringify(wrong)}`).toBe(false);
  }
  expect(says(lookChange, { occurred_at: NOON })({ platform: "ios" })).toBe(true);
  expect(says(lookChange, { occurred_at: NOON })({})).toBe(false);
  for (const text of ["ios", "other", "windows/steam", "other/other"]) expect([source.safeParse(text).success, statsPart.safeParse({ source: text }).success, playersPage.safeParse({ source: text }).success], text).toEqual([true, true, true]);
  for (const text of ["", "/", "ios/", "/steam", "steam", "IOS", "windows/steam/steam", "windows steam", "toString"]) expect(source.safeParse(text).success, text).toBe(false);
  for (const text of ["ios", "windows/steam"]) {
    const { platform, store } = partsOf(text);
    expect(sourceOf({ platform, ...(store && { store }) })).toBe(text);
  }
});
