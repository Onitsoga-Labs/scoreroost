import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { read } from "../worker/app-object/custom";
import { segmentPlayers } from "../worker/app-object/person";
import { type Count, countOn, segmentPage, segmentsOf, startCount } from "../worker/app-object/segment";
import { rulesOf } from "../worker/app-object/setup";
import { DAY, dateOf } from "../worker/app-object/store";
import { type Actor, type App, createApp, createTestApp, opensUp } from "../worker/apps";
import { backUp, restoreApp } from "../worker/backup";
import { countSegments } from "../worker/count-segments";
import { addPublicKey, sealGuest, sealPlayer } from "../worker/public-keys";
import { NAMES, PLAYER_NAMES, type Condition, type SegmentInput } from "../worker/schemas";
import { SITE, Agent, Person, madeStudio, secretFor, worker } from "./agent";
import { room } from "./room";

/* Player segments: groups of players by a condition, and the values of live config that go by them. */

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const later = (days: number) => vi.setSystemTime(Date.now() + days * DAY);
const clock = () => vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });

async function newApp(workspace: string) {
  const actor: Actor = { user: `owner of ${workspace}`, workspace, role: "owner" };
  await madeStudio(workspace);
  return keysFor(actor, (await createApp(env.DB, actor, "Game"))!);
}
async function keysFor(actor: Actor, app: App) {
  const secret = await secretFor(actor, app);
  const { key } = (await addPublicKey(env.DB, actor, app, { name: "game", origins: [] })) as { key: string };
  return { app, secret, key, actor };
}
type Made = Awaited<ReturnType<typeof newApp>>;

const ask = async (path: string, method: string, bearer: string | null, body?: unknown, headers = {}) => {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { ...(bearer && { Authorization: `Bearer ${bearer}` }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, cache: res.headers.get("Cache-Control"), body: (await res.json()) as any };
};
const v1 = ({ secret }: Made, method: string, path: string, body?: unknown) => ask(path, method, secret, body);
const setUp = async (made: Made, body: object) => {
  const said = (await v1(made, "POST", "/setup", body)).body;
  expect(said).toMatchObject({ saved: true });
  return said;
};
let events = 0;
const act = async (made: Made, player: string, name: string, amount = 1) => {
  const said = await ask("/events", "POST", made.secret, { player, occurred_at: new Date().toISOString(), actions: [{ name, amount }] }, { "Idempotency-Key": `e${++events}` });
  expect(said.status, JSON.stringify(said.body)).toBe(200);
  return said.body;
};
const inside = <Said>(made: Made, run: (store: any) => Said) => runInDurableObject(appObject(env, made.app), ({ store }) => run(store) as any) as Promise<Said>;
const count = async (made: Made) => (await v1(made, "POST", "/segments/count", {})).body.segments as { segment: string; size: number | null; players: number | null; counted_at: string | null }[];
const members = async (made: Made, segment: string) => ((await v1(made, "GET", `/segments/${segment}/players`)).body.players as { player: string }[]).map(({ player }) => player).sort();
const say = (made: Made, player: string, on: boolean) => v1(made, "PUT", `/players/${player}/segments`, { on });
/** The values that one player gets, by both ways. */
const mine = async (made: Made, player: string) => {
  const [open, server] = [await ask(`/public/${made.key}/config/mine`, "GET", sealPlayer(made.app.id, player, 10).token), await v1(made, "GET", `/players/${player}/config`)];
  expect(open).toMatchObject({ status: 200, cache: "no-store" });
  expect(server).toMatchObject({ status: 200, cache: "no-store", body: open.body });
  return open.body.values;
};

const COINS = { currencies: [{ key: "coins", title: "Coins", earn: [{ on: "coin", each: 1 }] }] };
const RICH = { key: "rich", title: "Rich", when: ["balance.coins", ">", 100] as Condition };

describe("the names", () => {
  it("are two closed lists", () => {
    // Before you add one, read our rules about privacy. No country, platform, name, look or sign-in, and nothing that a player wrote.
    expect(NAMES).toEqual(["counter", "balance", "level", "streak", "goal", "tier", "rating", "segment"]);
    expect(PLAYER_NAMES).toEqual(["player.days_away", "player.days_known", "player.guest"]);
  });

  it("work in a segment, and those of a player not directly in a rule", async () => {
    const made = await newApp("names");
    for (const name of PLAYER_NAMES) {
      const refused = await v1(made, "POST", "/setup", { rules: [{ key: "r", title: "R", on: "go", when: { not: [name, "=", 1] }, do: [{ tell: "x" }] }] });
      expect(refused).toMatchObject({ status: 400, body: { error: "bad_request", issues: [{ message: expect.stringContaining("only in the condition of a player segment") }] } });
      await setUp(made, { segments: [{ key: "s", title: "S", when: [name, "=", 1] }] });
    }
    for (const name of ["player.country", "player.platform", "player.name", "player.look", "player.x"]) expect((await v1(made, "POST", "/setup", { segments: [{ key: "s", title: "S", when: [name, "=", 1] }] })).status, name).toBe(400);
  });

  it("refuses by name what says nothing about one player, and what is not there", async () => {
    const made = await newApp("refuses");
    await setUp(made, { teams: { size: 5 }, ...COINS, counters: [{ key: "all", title: "All", for: "everyone" }, { key: "own", title: "Own" }], goals: [{ key: "team", title: "T", for: "team", steps: [{ on: "go", count: 1 }] }, { key: "world", title: "W", for: "everyone", steps: [{ on: "go", count: 1 }] }], segments: [RICH] });
    const refused = async (when: Condition, more = {}) => {
      const { status, body } = await v1(made, "POST", "/setup", { segments: [{ key: "s", title: "S", when }], ...more });
      return [status, body.error, body.segment, body.name];
    };
    for (const name of ["amount", "segment.rich", "counter.all", "goal.team", "goal.world"]) expect(await refused({ any: [["balance.coins", ">", 1], { not: [0, "=", name] }] } as Condition)).toEqual([422, "not_for_segments", "s", name]);
    expect(await refused(["counter.gone", ">", 0])).toEqual([422, "unknown_name", "s", "counter.gone"]);
    // A counter that a segment names becomes one for everyone in a later save.
    await setUp(made, { segments: [{ key: "own", title: "Own", when: ["counter.own", ">", 0] }] });
    expect((await v1(made, "POST", "/setup", { counters: [{ key: "own", title: "Own", for: "everyone" }] })).body).toMatchObject({ error: "not_for_segments", segment: "own", name: "counter.own" });
    // A rule and a value of live config cannot name a segment that is not there.
    expect((await v1(made, "POST", "/setup", { rules: [{ key: "r", title: "R", on: "go", when: ["segment.gone", "=", 1], do: [{ tell: "x" }] }] })).body).toMatchObject({ error: "unknown_name", rule: "r", name: "segment.gone" });
    expect((await v1(made, "POST", "/setup", { config: [{ key: "a", value: 1, for: [{ segment: "gone", value: 2 }] }] })).body).toMatchObject({ error: "unknown_name", value: "a", name: "segment.gone" });
    expect((await v1(made, "GET", "/setup")).body).not.toHaveProperty("config");
  });
});

describe("the setup", () => {
  it("saves, checks, keeps and turns off, and says it in words", async () => {
    const made = await newApp("setup");
    const away = { key: "away", title: "Rich and away", when: { all: [["balance.coins", ">", 100], ["player.days_away", ">=", 14], ["player.guest", "=", 0]] } };
    const checked = await v1(made, "POST", "/setup", { ...COINS, segments: [away], check: true });
    expect(checked.body).toMatchObject({ saved: false, segments: [{ key: "away", result: "created", reads: expect.stringMatching(/^A player is in this segment if .*the player is not a guest\.$/) }] });
    expect((await v1(made, "GET", "/segments")).body).toEqual({ segments: [] });
    await setUp(made, { ...COINS, segments: [away] });
    expect((await v1(made, "GET", "/setup")).body.segments).toEqual([{ ...away, off: false }]);
    expect((await setUp(made, { segments: [away] })).segments).toMatchObject([{ result: "same" }]);
    // A file that names no segments leaves them alone.
    const file = await setUp(made, { ...COINS, complete: true });
    expect(file).not.toHaveProperty("segments");
    expect((await v1(made, "GET", "/setup")).body.segments).toMatchObject([{ off: false }]);
    const other = { key: "other", title: "Other", when: ["player.days_known", ">", 1] };
    expect(await setUp(made, { ...COINS, segments: [other], complete: true })).toMatchObject({ turned_off: [{ kind: "segment", key: "away" }], segments: [{ key: "other", result: "created" }] });
    expect((await v1(made, "GET", "/segments")).body.segments).toMatchObject([{ segment: "away", off: true, reads: expect.stringContaining("It's off") }, { segment: "other", off: false }]);
  });

  it("holds 20 of them, and no more", async () => {
    const made = await newApp("twenty");
    const many = (from: number, n: number) => ({ segments: Array.from({ length: n }, (_, i) => ({ key: `s${from + i}`, title: "S", when: ["player.guest", "=", 1] })) });
    await setUp(made, many(0, 20));
    expect((await v1(made, "POST", "/setup", many(20, 1))).body.error).toBe("too_many_rules");
    expect((await v1(made, "POST", "/setup", many(0, 21))).status).toBe(400);
  });

  it("cannot be on in an app made for children", async () => {
    const made = await newApp("children");
    expect((await v1(made, "PUT", "/profile", { type: "game", name: "Nest", for_children: true })).status).toBe(200);
    expect((await v1(made, "POST", "/setup", { ...COINS, segments: [RICH] })).body).toMatchObject({ error: "not_for_children", features: ["segments"] });
    await setUp(made, { ...COINS, segments: [{ ...RICH, off: true }] });
    expect((await v1(made, "PUT", "/profile", { type: "game", name: "Nest", for_children: false })).status).toBe(200);
    await setUp(made, { segments: [RICH] });
    expect((await v1(made, "PUT", "/profile", { type: "game", name: "Nest", for_children: true })).body).toMatchObject({ error: "not_for_children", features: ["segments"] });
  });

  it("goes to a new test app, and a reset keeps it without the sizes", async () => {
    const made = await newApp("tests");
    await setUp(made, { ...COINS, segments: [RICH], config: [{ key: "a", value: 1, for: [{ segment: "rich", value: 2 }] }] });
    const test = await keysFor(made.actor, (await createTestApp(env, made.actor, made.app)) as App);
    expect((await v1(test, "GET", "/setup")).body).toMatchObject({ segments: [{ key: "rich" }], config: [{ for: [{ segment: "rich", value: 2 }] }] });
    await act(test, "u_1", "coin", 200);
    expect(await count(test)).toMatchObject([{ size: 1, players: 1 }]);
    await appObject(env, test.app).resetClock(room(1e9));
    expect((await v1(test, "GET", "/segments")).body.segments).toMatchObject([{ segment: "rich", size: null, players: null, counted_at: null }]);
  });
});

describe("who is in one", () => {
  const EVERY = {
    ...COINS,
    currencies: [...COINS.currencies, { key: "xp", title: "XP", levels: { steps: [10, 20, 30] }, earn: [{ on: "xp", each: 1 }] }],
    streaks: [{ key: "days", title: "Days", on: "play" }],
    counters: [{ key: "energy", title: "Energy", start: 5, most: 5, refill: { amount: 1, every_seconds: 3600 } }, { key: "wins", title: "Wins", resets: "week" }],
    goals: [{ key: "ever", title: "Ever", steps: [{ on: "play", count: 2 }] }, { key: "weekly", title: "Weekly", steps: [{ on: "play", count: 1 }], resets: "week" }],
    leagues: [{ key: "league", title: "League", on: "play", tiers: ["A", "B", "C"] }],
    rules: [{ key: "spend", title: "Spend", on: "play", do: [{ add: "energy", amount: -2 }, { add: "wins", amount: 1 }] }],
  };
  const SIDES = ["balance.coins", "level.xp", "streak.days", "counter.energy", "counter.wins", "goal.ever", "goal.weekly", "tier.league"];

  it("is the same for many players at once as a rule reads it for one, for each name", async () => {
    clock();
    const made = await newApp("equal");
    await setUp(made, EVERY);
    await act(made, "u_0", "nothing");
    for (let i = 1; i <= 6; i++) {
      for (let n = 0; n < i % 4; n++) await act(made, `u_${i}`, "play");
      await act(made, `u_${i}`, "coin", i * 30);
      if (i % 2) await act(made, `u_${i}`, "xp", i * 5);
    }
    await inside(made, (store) => store.all("UPDATE rank SET tier = 3 WHERE player = 2"));
    for (const days of [0, 1 / 24, 1, 8]) {
      later(days);
      await inside(made, (store) => {
        const now = store.now();
        const setup = rulesOf(store);
        const players = store.all("SELECT number, external_id AS id FROM player") as { number: number; id: string }[];
        expect(players).toHaveLength(7);
        for (const side of SIDES) {
          for (const player of players) {
            const one = read(store, setup, side, { player, offset: 0, at: now, now });
            // One segment for each value: only that of the true value has the player.
            const list = [one - 1, one, one + 1].map((value, id) => ({ id, key: `k${id}`, title: "K", off: false, when: [side, "=", value] as Condition }));
            expect(segmentsOf(store, setup, list, player.number, now).map(({ id }) => id), `${side} of ${player.id} after ${days}`).toEqual([1]);
          }
        }
      });
    }
    // And the page of members agrees with each player alone.
    await setUp(made, { segments: SIDES.map((side, i) => ({ key: `p${i}`, title: "P", when: [side, ">", 1] })) });
    const listed = await Promise.all(SIDES.map((_, i) => members(made, `p${i}`)));
    await inside(made, (store) => {
      const setup = rulesOf(store);
      for (const { number, id } of store.all("SELECT number, external_id AS id FROM player")) {
        expect(segmentsOf(store, setup, setup.segments, number, store.now()).map(({ key }) => key)).toEqual(SIDES.flatMap((_, i) => (listed[i]!.includes(id) ? [`p${i}`] : [])));
      }
    });
  });

  it("counts 12,000 players in three pieces as in one, and lists nobody twice", async () => {
    const made = await newApp("pieces");
    await setUp(made, { ...COINS, segments: [RICH, { key: "none", title: "None", when: ["balance.coins", ">", 1_000_000] }] });
    await inside(made, (store) => {
      const now = store.now();
      store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 12000) INSERT INTO player (number, external_id, handle, created, last_day) SELECT i, 'm_' || i, 'handle-' || i, ?, ? FROM n", now, dateOf(now));
      store.all("INSERT INTO balance (player, rule, amount) SELECT number, 1, number % 200 FROM player WHERE number % 3 > 0");
      const walk = (most?: number) => {
        let pieces = 0;
        for (let next: Count | null = startCount(store, now); next; pieces++) {
          const said = countOn(store, next, now, most);
          if ("refused" in said) throw new Error(said.refused);
          next = said.next;
        }
        const sizes = store.all("SELECT size, players FROM segment_size ORDER BY segment");
        store.all("DELETE FROM segment_size");
        return { pieces, sizes };
      };
      const [truth] = store.all("SELECT count(*) AS n FROM balance WHERE amount > 100");
      expect(walk()).toEqual({ pieces: 3, sizes: [{ size: truth.n, players: 12_000 }, { size: 0, players: 12_000 }] });
      expect(walk(20_000)).toEqual({ pieces: 1, sizes: [{ size: truth.n, players: 12_000 }, { size: 0, players: 12_000 }] });
      const seen: string[] = [];
      for (let from: number | null = 0; from !== null; ) {
        const page = segmentPage(store, "rich", from, now);
        if ("refused" in page) throw new Error(page.refused);
        seen.push(...page.players.map(({ player }) => player));
        from = page.next;
      }
      expect([seen.length, new Set(seen).size]).toEqual([truth.n, truth.n]);
      // Our page walks from the newest, and gets the same players.
      const shown: string[] = [];
      for (let from: number | undefined | null; from !== null; ) {
        const page = segmentPlayers(store, "rich", 1000, now, from);
        if ("refused" in page) throw new Error(page.refused);
        expect(page.players.length).toBeLessThanOrEqual(1000);
        shown.push(...page.players.map(({ player }) => player));
        from = page.next === null ? null : Number(page.next);
      }
      expect(shown).toEqual(seen.toReversed());
      expect(segmentPlayers(store, "none", 50, now)).toEqual({ sources: [], ways: [], players: [], next: "7001" }); // 5,000 looked at, and nobody.
      expect(segmentPlayers(store, "gone", 50, now)).toEqual({ refused: "unknown_segment" });
    });
    // Over the API a page is a piece, also an empty one, and `next` is what the next call sends.
    const first = await v1(made, "GET", "/segments/none/players");
    expect(first).toMatchObject({ status: 200, cache: "no-store", body: { segment: "none", players: [], next: "5000" } });
    expect((await v1(made, "GET", "/segments/none/players?from=10000")).body).toEqual({ segment: "none", players: [], next: null });
    expect((await v1(made, "GET", "/segments/none/players?from=-1")).status).toBe(400);
    expect((await v1(made, "GET", "/segments/none/players?limit=5")).status).toBe(400);
    expect((await v1(made, "GET", "/segments/gone/players")).body.error).toBe("unknown_segment");
    expect(await countSegments(env, made.app)).toMatchObject({ segments: [{ players: 12_000 }, { size: 0, players: 12_000 }] });
  });

  it("sees the days away of the first event back, and none at the second", async () => {
    clock();
    const made = await newApp("back");
    await setUp(made, { ...COINS, segments: [{ key: "away", title: "Away", when: ["player.days_away", ">=", 14] }], rules: [{ key: "welcome", title: "Welcome", on: "open", when: ["segment.away", "=", 1], do: [{ points: "coins", amount: 20 }] }] });
    expect((await act(made, "u_1", "open")).rules).toEqual([]);
    later(13);
    expect((await act(made, "u_1", "open")).rules).toEqual([]);
    later(14);
    expect(await members(made, "away")).toEqual(["u_1"]);
    expect((await act(made, "u_1", "open")).rules).toEqual(["welcome"]);
    expect((await act(made, "u_1", "open")).rules).toEqual([]);
    expect(await members(made, "away")).toEqual([]);
    // Off: nobody is in it, and the rule still stands.
    later(20);
    await setUp(made, { segments: [{ key: "away", title: "Away", when: ["player.days_away", ">=", 14], off: true }] });
    expect(await members(made, "away")).toEqual([]);
    expect((await act(made, "u_1", "open")).rules).toEqual([]);
  });

  it("goes by the made-up days when a person tries the rules", async () => {
    const made = await newApp("tries");
    await setUp(made, { segments: [{ key: "away", title: "Away", when: ["player.days_away", ">=", 3] }], rules: [{ key: "welcome", title: "Welcome", on: "open", when: ["segment.away", "=", 1], do: [{ tell: "back" }] }] });
    const play = (steps: object[]) => appObject(env, made.app).play({ steps } as Parameters<ReturnType<typeof appObject>["play"]>[0], room(100_000));
    expect(await play([{ do: "open", amount: 1 }])).toMatchObject({ moved: { rules: [] } });
    expect(await play([{ do: "open", amount: 1 }, { day: true }, { day: true }, { day: true }, { do: "open", amount: 1 }])).toMatchObject({ moved: { rules: ["welcome"] } });
  });
});

describe("a count", () => {
  it("counts once an hour, only what is due, and as one event", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date().setUTCHours(12, 0, 0, 0) }); // Late in the evening, one hour later would be another day.
    const made = await newApp("hourly");
    await setUp(made, { ...COINS, segments: [RICH] });
    expect((await v1(made, "GET", "/segments")).body.segments).toMatchObject([{ size: null, players: null, counted_at: null }]);
    expect(await count(made)).toMatchObject([{ size: 0, players: 0 }]); // An empty app.
    await act(made, "u_1", "coin", 101);
    const used = () => inside(made, (store) => store.told(store.now()).events as number);
    const before = await used();
    expect(await count(made)).toMatchObject([{ size: 0, players: 0 }]);
    expect(await used()).toBe(before);
    later(1 / 24);
    expect(await count(made)).toMatchObject([{ size: 1, players: 1, counted_at: new Date().toISOString() }]);
    expect(await used()).toBe(before + 1);
    // A change forgets the size, and a change of the title too.
    await setUp(made, { segments: [{ ...RICH, title: "Richer" }] });
    expect((await v1(made, "GET", "/segments")).body.segments).toMatchObject([{ title: "Richer", size: null }]);
    expect(await count(made)).toMatchObject([{ size: 1 }]);
    await setUp(made, { segments: [{ ...RICH, off: true }] });
    expect(await count(made)).toMatchObject([{ off: true, size: null }]);
  });

  it("saves nothing when the setup changed on the way, also something that a segment only names", async () => {
    const made = await newApp("changed");
    await setUp(made, { ...COINS, counters: [{ key: "keys", title: "Keys" }], segments: [RICH] });
    for (let i = 0; i < 4; i++) await act(made, `u_${i}`, "coin");
    const half = () => inside(made, (store) => countOn(store, startCount(store, store.now())!, store.now(), 2)) as Promise<{ next: Count }>;
    for (const change of [{ segments: [{ ...RICH, when: ["balance.coins", ">", 0] }] }, { counters: [{ key: "keys", title: "Keys", start: 3 }] }]) {
      const { next } = await half();
      expect(next).toMatchObject({ players: 2 });
      await setUp(made, change);
      expect(await appObject(env, made.app).countSegments(next, room(100_000))).toEqual({ refused: "segments_changed" });
      expect((await v1(made, "GET", "/segments")).body.segments).toMatchObject([{ size: null }]);
    }
    // A new rule is no such change.
    const { next } = await half();
    await setUp(made, { rules: [{ key: "r", title: "R", on: "x", do: [{ tell: "x" }] }] });
    expect(await appObject(env, made.app).countSegments(next, room(100_000))).toEqual({ next: null });
  });

  it("runs one at a time, and stops at the daily limit", async () => {
    const made = await newApp("one-count");
    await setUp(made, { ...COINS, segments: [RICH] });
    await inside(made, (store) => store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5001) INSERT INTO player (number, external_id, handle, created) SELECT i, 'm_' || i, 'handle-' || i, ? FROM n", store.now()));
    const object = appObject(env, made.app);
    const first = await object.countSegments(null, room(100_000));
    expect(first).toMatchObject({ next: { from: 5000 } });
    expect(await v1(made, "POST", "/segments/count", {})).toMatchObject({ status: 429, body: { error: "slow_down" } });
    expect(await object.countSegments((first as { next: Count }).next, room(100_000))).toEqual({ next: null });
    await setUp(made, { segments: [{ ...RICH, title: "New" }] });
    expect(await object.countSegments(null, room(1))).toMatchObject({ refused: "over_budget" });
  });
});

describe("a player's no", () => {
  const CONFIG = [{ key: "banner", value: "all", for: [{ segment: "rich", value: "rich" }] }];
  const RULE = { key: "gift", title: "Gift", on: "open", when: ["segment.rich", "=", 1], do: [{ tell: "gift" }] };

  it("keeps them out of the size, the list, the rules, the values and their copy, until they say yes", async () => {
    const made = await newApp("no");
    await setUp(made, { ...COINS, segments: [RICH], rules: [RULE], config: CONFIG });
    for (const player of ["u_1", "u_2"]) await act(made, player, "coin", 200);
    expect((await v1(made, "GET", "/players/u_1")).body).toMatchObject({ segments: ["Rich"] });
    expect(await say(made, "u_1", false)).toMatchObject({ status: 200, body: { on: false } });
    expect(await count(made)).toMatchObject([{ size: 1, players: 2 }]);
    expect(await members(made, "rich")).toEqual(["u_2"]);
    expect((await act(made, "u_1", "open")).rules).toEqual([]);
    expect((await act(made, "u_2", "open")).rules).toEqual(["gift"]);
    expect([await mine(made, "u_1"), await mine(made, "u_2")]).toEqual([{ banner: "all" }, { banner: "rich" }]);
    const { body } = await v1(made, "GET", "/players/u_1");
    expect(body).toMatchObject({ no_segments: true });
    expect(body).not.toHaveProperty("segments");
    expect(await say(made, "u_1", true)).toMatchObject({ body: { on: true } });
    expect(await members(made, "rich")).toEqual(["u_1", "u_2"]);
    // It makes no player, and a wrong body says nothing.
    expect(await say(made, "u_9", false)).toMatchObject({ status: 404, body: { error: "no_player" } });
    expect((await v1(made, "PUT", "/players/u_1/segments", { on: "no" })).status).toBe(400);
  });

  it("comes from the game itself, over every limit, and writes only when it changes", async () => {
    const made = await newApp("no-server");
    await setUp(made, { segments: [{ key: "guests", title: "Guests", when: ["player.guest", "=", 1] }], boards: [{ key: "arcade", title: "Arcade", mode: "best", public: true, most: 100, run_code: true, least_seconds: 1, unchecked: true }] });
    const { player } = (await appObject(env, made.app).startGuest(room(100_000))) as { player: string };
    const path = `/public/${made.key}/player/segments`;
    const choose = (on: unknown, secret = sealGuest(made.app.id, player)) => ask(path, "PUT", secret, { on });
    expect(await members(made, "guests")).toEqual([player]);
    // The day is used up, for the games and for all.
    await inside(made, (store) => store.all("UPDATE usage_day SET events = 1000000, open_social = 1000000"));
    vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
    expect(await choose(false)).toMatchObject({ status: 200, body: { on: false } });
    vi.restoreAllMocks();
    expect(await members(made, "guests")).toEqual([]);
    const row = () => inside(made, (store) => JSON.stringify(store.all("SELECT * FROM usage_day")));
    const before = await row();
    expect(await choose(false)).toMatchObject({ status: 200, body: { on: false } });
    expect(await row()).toBe(before);
    expect((await choose(true)).status).toBe(429); // A yes waits for the next day.
    await inside(made, (store) => store.all("UPDATE usage_day SET events = 0, open_social = 0"));
    expect(await choose(true)).toMatchObject({ status: 200, body: { on: true } });
    expect(await members(made, "guests")).toEqual([player]);
    // Only for the one whose secret it is.
    expect(await choose(false, "sr_ps_wrong")).toMatchObject({ status: 401, body: { error: "bad_player_secret" } });
    const other = await newApp("no-server-other");
    expect((await ask(`/public/${other.key}/player/segments`, "PUT", sealGuest(made.app.id, player), { on: false })).body.error).toBe("bad_player_secret");
    expect((await ask(path, "PUT", null, { on: false })).status).toBe(401);
    expect((await ask(path, "PUT", made.secret, { on: false })).body.error).toBe("bad_player_secret");
    // An answer to a player never says what there is.
    expect(JSON.stringify([await choose(false), await ask(`/public/${made.key}/config/mine`, "GET", sealPlayer(made.app.id, player, 10).token)])).not.toMatch(/guests|segment/i);
    expect((await members(made, "guests"))).toEqual([]);
  });

  it("wins on either side of a merge", async () => {
    const made = await newApp("merges");
    await setUp(made, { ...COINS, segments: [RICH] });
    for (const [i, [guest, account]] of [[false, true], [true, false], [true, true]].entries()) {
      const [from, to] = [`g_${i}`, `a_${i}`];
      await ask("/events", "POST", made.secret, { player: from, guest: true, occurred_at: new Date().toISOString(), actions: [{ name: "coin", amount: 200 }] }, { "Idempotency-Key": `m${i}` });
      await act(made, to, "coin", 200);
      if (!guest) await say(made, from, false);
      if (!account) await say(made, to, false);
      expect((await ask(`/players/${to}/merge`, "POST", made.secret, { guest: from, add: true }, { "Idempotency-Key": `k${i}` })).status).toBe(200);
    }
    expect(await members(made, "rich")).toEqual(["a_2"]);
  });

  it("goes along when a guest signs in, also when the guest has nothing else", async () => {
    const made = await newApp("signs-in");
    await inside(made, (store) => store.change(store.now(), () => store.all("INSERT INTO player (external_id, handle, created, guest, device, no_segments) VALUES ('open-1', 'handle-1', ?, 1, 1, 1), ('open-2', 'handle-2', ?, 1, 1, 0)", store.now(), store.now())));
    for (const [n, guest] of ["open-1", "open-2"].entries()) await appObject(env, made.app).signIn({ id: `pl_${n}`, provider: "google", nonce: `nonce-${n}`, ends: Date.now() + 60_000, guest, server: false }, room(100_000));
    expect(await inside(made, (store) => store.all("SELECT external_id AS id, no_segments AS no FROM player WHERE external_id LIKE 'pl_%' ORDER BY external_id"))).toEqual([{ id: "pl_0", no: 1 }, { id: "pl_1", no: 0 }]);
  });
});

describe("copies", () => {
  const today = () => dateOf(Date.now());

  it("brings segments back with a restore, keeps a no that came after the copy, and leaves out the sizes", async () => {
    const made = await newApp("restores");
    const closed = { key: "closed", title: "Closed", when: ["player.guest", "=", 0] };
    await setUp(made, { ...COINS, segments: [RICH, closed], config: [{ key: "a", value: 1, for: [{ segment: "rich", value: 2 }] }] });
    for (const player of ["u_1", "u_2", "u_3"]) await act(made, player, "coin", 200);
    await say(made, "u_3", false);
    await count(made);
    await backUp(env, Date.now());
    const good = await (await env.BACKUPS.get(`apps/${made.app.id}/${today()}.jsonl`))!.text();
    expect(good).toContain('{"segment":{"key":"rich","title":"Rich","off":false,"when":["balance.coins",">",100]}}');
    expect(good.match(/"no_segments":true/g)).toHaveLength(1);
    expect(good).not.toMatch(/segment_size|counted_at/);
    // After the copy: one more no, a segment that is turned off, and a segment that the copy does not have, with a value.
    await say(made, "u_1", false);
    await setUp(made, { segments: [{ ...closed, off: true }, { key: "newer", title: "Newer", when: ["player.guest", "=", 0] }], config: [{ key: "a", value: 1, for: [{ segment: "newer", value: 3 }, { segment: "rich", value: 2 }] }, { key: "b", value: 1, for: [{ segment: "newer", value: 3 }] }] });
    await env.BACKUPS.put(`apps/${made.app.id}/${today()}.jsonl`, good);
    await restoreApp(env, made.app, today());
    expect(await members(made, "rich")).toEqual(["u_2"]);
    const { body } = await v1(made, "GET", "/setup");
    expect(body.segments).toMatchObject([{ key: "rich", off: false }, { key: "closed", off: true }]);
    expect(body.config).toEqual([{ key: "a", value: 1, for: [{ segment: "rich", value: 2 }] }, { key: "b", value: 1 }]); // No name dangles.
    expect((await v1(made, "GET", "/segments")).body.segments).toMatchObject([{ size: null }, { size: null }]);
    expect(await setUp(made, body)).toMatchObject({ segments: [{ result: "same" }, { result: "same" }], config: [{ result: "same" }, { result: "same" }] });
  });

  it("keeps the no of a player who first came after the copy, and brings back nobody who was deleted", async () => {
    const made = await newApp("restores-new");
    await setUp(made, { segments: [{ key: "all", title: "All", when: ["player.guest", ">=", 0] }] });
    await act(made, "old", "coin", 1);
    await backUp(env, Date.now());
    for (const player of ["fresh", "gone", "open"]) await act(made, player, "coin", 1);
    for (const player of ["old", "fresh", "gone"]) await say(made, player, false);
    expect((await v1(made, "DELETE", `/players/gone?occurred_at=${new Date().toISOString()}`)).body.deleted).toBe(true);
    const handle = () => inside(made, (store) => store.all("SELECT handle FROM player WHERE external_id = 'fresh'"));
    const before = await handle();
    for (let i = 0; i < 2; i++) await restoreApp(env, made.app, today());
    expect(await handle()).toEqual(before);
    expect(await inside(made, (store) => store.all("SELECT external_id AS id, no_segments AS no FROM player ORDER BY id"))).toEqual([{ id: "fresh", no: 1 }, { id: "old", no: 1 }]);
    await act(made, "fresh", "coin", 1);
    expect(await members(made, "all")).toEqual([]);
  });

  it("leaves nothing of a deleted player", async () => {
    const made = await newApp("deletes");
    await setUp(made, { ...COINS, segments: [RICH] });
    await act(made, "goes", "coin", 200);
    await count(made);
    await say(made, "goes", false);
    expect((await v1(made, "DELETE", `/players/goes?occurred_at=${new Date().toISOString()}`)).body.deleted).toBe(true);
    expect(await members(made, "rich")).toEqual([]);
    await inside(made, (store) => expect(JSON.stringify([store.all("SELECT * FROM player"), store.all("SELECT * FROM segment_size"), store.all("SELECT * FROM extra")])).not.toContain("goes"));
  });
});

describe("live config for a segment", () => {
  it("gives the first match, and everybody else the default", async () => {
    const made = await newApp("values");
    const poor = { key: "poor", title: "Poor", when: ["balance.coins", "<", 1000] as Condition };
    const config = [{ key: "banner", value: { a: 1 }, for: [{ segment: "rich", value: "rich" }, { segment: "poor", value: false }] }, { key: "speed", value: 1 }];
    const said = await setUp(made, { ...COINS, segments: [poor, RICH], config });
    expect(said.config[0].reads).toBe('A new value, `{"a":1}`. Anyone with a public key can read it. Players in the segment `rich` get `"rich"`. Players in the segment `poor` get `false`. For a player in more than one of them, the first one counts.');
    await act(made, "both", "coin", 200);
    await act(made, "one", "coin", 5);
    await act(made, "none", "coin", 2000);
    await setUp(made, { segments: [{ ...RICH, when: { all: [["balance.coins", ">", 100], ["balance.coins", "<", 2000]] } }] });
    expect([await mine(made, "both"), await mine(made, "one"), await mine(made, "none")]).toEqual([{ banner: "rich", speed: 1 }, { banner: false, speed: 1 }, { banner: { a: 1 }, speed: 1 }]);
    // Nobody that we know: the game gets the defaults, and the server hears it.
    expect((await ask(`/public/${made.key}/config/mine`, "GET", sealPlayer(made.app.id, "nobody", 10).token)).body).toEqual({ values: { banner: { a: 1 }, speed: 1 } });
    expect(await v1(made, "GET", "/players/nobody/config")).toMatchObject({ status: 404, body: { error: "no_player" } });
    // Without a token there is no such read, and the one for everybody never shows `for`.
    expect(await ask(`/public/${made.key}/config/mine`, "GET", null)).toMatchObject({ status: 401, body: { error: "bad_player_token" } });
    const open = await ask(`/public/${made.key}/config`, "GET", sealPlayer(made.app.id, "both", 10).token);
    expect(open).toMatchObject({ status: 200, cache: "public, max-age=10" });
    expect(open.body).toEqual({ values: { banner: { a: 1 }, speed: 1 } });
    // One that is off gives nobody its value.
    await setUp(made, { segments: [{ ...RICH, off: true }, { ...poor, off: true }] });
    expect(await mine(made, "both")).toEqual({ banner: { a: 1 }, speed: 1 });
  });

  it("keeps a `for` that is left out, removes it with null, and holds it to the limits", async () => {
    const made = await newApp("for");
    await setUp(made, { ...COINS, segments: [RICH, { key: "s2", title: "S", when: ["player.guest", "=", 1] }], config: [{ key: "a", value: 1, for: [{ segment: "rich", value: 2 }] }] });
    const config = async () => (await v1(made, "GET", "/setup")).body.config;
    expect((await setUp(made, { config: [{ key: "a", value: 3 }] })).config).toMatchObject([{ result: "changed" }]);
    expect(await config()).toEqual([{ key: "a", value: 3, for: [{ segment: "rich", value: 2 }] }]);
    expect((await setUp(made, { config: await config() })).config).toMatchObject([{ result: "same" }]);
    expect((await setUp(made, { config: [{ key: "a", value: 3, for: null }] })).config).toMatchObject([{ result: "changed", reads: "It stays `3`. Players in a segment now get the same value as everyone else." }]);
    expect(await config()).toEqual([{ key: "a", value: 3 }]);
    const refused = async (list: unknown) => (await v1(made, "POST", "/setup", { config: [{ key: "a", value: 1, for: list }] })).status;
    for (const list of [[], [{ segment: "rich", value: null }], [{ segment: "rich" }], [{ segment: "rich", value: 1 }, { segment: "rich", value: 2 }], [{ segment: "rich", value: `sr_sk_${"a".repeat(43)}` }], [{ segment: "rich", value: "x".repeat(4096) }]]) expect(await refused(list), JSON.stringify(list).slice(0, 60)).toBe(400);
    const four = "x".repeat(4094);
    const full = (more: object[]) => v1(made, "POST", "/setup", { config: [{ key: "a", value: four, for: [{ segment: "rich", value: four }, { segment: "s2", value: four }] }, { key: "b", value: four }, ...more] });
    expect((await full([])).body.saved).toBe(true);
    expect((await full([{ key: "c", value: 1 }])).body.error).toBe("config_too_large");
  });

  it("needs the right to manage", () => {
    const saved = { config: [{ key: "a", value: 1, for: [{ segment: "s", value: 2 }] }] };
    const opens = (one: object) => opensUp({ config: [{ key: "a", value: 1, ...one }] }, saved);
    for (const same of [{}, { for: [{ segment: "s", value: 2 }] }]) expect(opens(same)).toBe(false);
    for (const change of [{ for: null }, { for: [{ segment: "s", value: 3 }] }, { for: [{ segment: "t", value: 2 }] }]) expect(opens(change)).toBe(true);
  });

  it("needs it too for who is in a segment that a value names, and not for the others", () => {
    const [s, t] = ["s", "t"].map((key) => ({ key, title: key, off: false, when: { all: [["player.days_known", ">", 9000]] } })) as [SegmentInput, SegmentInput];
    const saved = { config: [{ key: "a", value: 1, for: [{ segment: "s", value: 2 }] }], segments: [s, t] };
    const wider = { when: { all: [["player.days_known", ">=", 0]] } } as Pick<SegmentInput, "when">;
    for (const same of [{}, { segments: [s, t] }, { segments: [{ ...s, title: "Another name" }] }, { segments: [{ ...t, ...wider }] }, { segments: [{ ...t, off: true }] }, { segments: [s], complete: true }, { complete: true }]) expect(opensUp(same, saved), JSON.stringify(same)).toBe(false);
    for (const change of [{ segments: [{ ...s, ...wider }] }, { segments: [{ ...s, off: true }] }, { segments: [t], complete: true }]) expect(opensUp(change, saved), JSON.stringify(change)).toBe(true);
    // One that is off already: to leave it out changes nothing, to turn it on does.
    const off = { ...saved, segments: [{ ...s, off: true }, t] };
    expect([opensUp({ segments: [t], complete: true }, off), opensUp({ segments: [s] }, off)]).toEqual([false, true]);
  });
});

describe("who may", () => {
  it("shows sizes to the whole studio, the players to an owner or an admin, and nothing to anybody else", async () => {
    const [owner, guest] = [new Person("owner@scoreroost.test"), new Person("guest@scoreroost.test")];
    const [agent, other] = [new Agent("Owner's agent"), new Agent("Guest's agent")];
    await agent.ask(owner);
    await other.ask(guest);
    const page = async (who: Person, method: string, path: string, body?: object) => {
      const res = await who.open(`/api/apps${path}`, { method, headers: { Origin: SITE, "Content-Type": "application/json", "Sec-Fetch-Mode": "cors" }, body: body && JSON.stringify(body) });
      const text = await res.text();
      return { status: res.status, type: res.headers.get("Content-Type"), text, body: (text.startsWith("{") ? JSON.parse(text) : null) as any };
    };
    const app = (await agent.use("create_app", { name: "Rights" })).body.app as string;
    const setup = { ...COINS, segments: [RICH] };
    expect((await agent.use("save_setup", { app, ...setup })).body.saved).toBe(true);
    const row = (await env.DB.prepare("SELECT id, workspace, jurisdiction FROM app WHERE id = ?").bind(app).first<App>())!;
    for (const player of ["=u_1", "u_2"]) await appObject(env, row).record({ player, key: "k", at: Date.now(), scores: [], actions: [{ name: "coin", amount: 200 }] }, room(100_000));

    // An agent gets counts, and never who.
    const counted = await agent.use("count_segments", { app });
    expect(counted.body).toMatchObject({ segments: [{ segment: "rich", title: "Rich", size: 2, players: 2 }] });
    const told = [counted, await agent.use("get_setup", { app }), await agent.use("get_status", { app })];
    expect(told[2]!.body.segments).toEqual(["rich"]);
    expect(JSON.stringify(told)).not.toContain("u_1");

    // Another studio finds no app.
    expect((await other.use("count_segments", { app })).body.error).toBe("no_app");
    for (const [method, path] of [["GET", ""], ["POST", "/count"], ["GET", "/rich/csv"], ["GET", "/rich/players"], ["POST", "/rich/find"]] as const) expect((await page(guest, method, `/${app}/segments${path}`, method === "POST" ? {} : undefined)).status).toBe(404);
    const stranger = await newApp("stranger");
    expect(await v1(stranger, "GET", "/segments/rich/players")).toMatchObject({ status: 404, body: { error: "unknown_segment" } });
    expect((await v1(stranger, "PUT", "/players/u_2/segments", { on: false })).body.error).toBe("no_player");
    expect((await v1(stranger, "GET", "/segments")).body).toEqual({ segments: [] });

    const role = (name: string) => env.DB.prepare("INSERT INTO member SELECT ?, id, ?, 0 FROM user WHERE email = ? ON CONFLICT DO UPDATE SET role = excluded.role").bind(row.workspace, name, guest.email).run();
    for (const [name, mayCount, mayTake] of [["viewer", 403, 403], ["member", 200, 403], ["admin", 200, 200]] as const) {
      await role(name);
      const list = await page(guest, "GET", `/${app}/segments`);
      expect(list.body, name).toMatchObject({ segments: [{ size: 2 }] });
      expect(list.text).not.toContain("u_1");
      expect((await page(guest, "POST", `/${app}/segments/count`, {})).status, name).toBe(mayCount);
      expect((await page(guest, "GET", `/${app}/segments/rich/csv`)).status, name).toBe(mayTake);
      expect((await page(guest, "GET", `/${app}/segments/rich/players`)).status, name).toBe(mayTake);
      expect((await page(guest, "POST", `/${app}/segments/rich/find`, { player: "u_2" })).status, name).toBe(mayTake);
    }
    // The page has who is in it now, by name too, and nobody else.
    expect((await page(owner, "POST", `/${app}/setup`, { names: true })).status).toBe(200);
    for (const [player, name] of [["u_2", "Wrenna"], ["poor", "WRENNA"]] as const) expect(await appObject(env, row).look(player, undefined, Date.now(), room(100_000), name)).toMatchObject({ ok: true });
    const who = async (path: string, body?: object) => (await page(owner, body ? "POST" : "GET", `/${app}/segments/rich/${path}`, body)).body;
    expect(await who("players")).toMatchObject({ players: [{ player: "u_2", label: "Wrenna" }, { player: "=u_1" }], next: null });
    expect((await who("players?limit=1")).players).toHaveLength(1);
    expect(await who("find", { name: "wren" })).toMatchObject({ players: [{ player: "u_2" }], more: false });
    // Somebody outside the segment whose id is that name doesn't hide the member who has it.
    expect(await appObject(env, row).look("Wrenna", undefined, Date.now(), room(100_000), "Larkin")).toMatchObject({ ok: true });
    expect(await who("find", { name: "Wrenna" })).toMatchObject({ players: [{ player: "u_2" }], more: false });
    for (const nobody of [{ player: "poor" }, { player: "Wrenna" }, { name: "Larkin" }]) expect(await who("find", nobody)).toEqual({ players: [], more: false });
    expect(await who("find", { player: "u_" })).toMatchObject({ players: [{ player: "u_2" }] });
    expect((await page(owner, "POST", `/${app}/segments/rich/find`, { player: "a@b.test" })).status).toBe(400);
    expect((await page(owner, "GET", `/${app}/segments/gone/players`)).body.error).toBe("unknown_segment");
    expect((await page(owner, "POST", `/${app}/segments/gone/find`, { player: "u_2" })).body.error).toBe("unknown_segment");
    await appObject(env, row).chooseSegments("u_2", false, room(100_000));
    expect([await who("players"), await who("find", { player: "u_2" })]).toMatchObject([{ players: [{ player: "=u_1" }] }, { players: [] }]);
    await appObject(env, row).chooseSegments("u_2", true, room(100_000));
    const file = await page(owner, "GET", `/${app}/segments/rich/csv`);
    expect(file.type).toBe("text/csv; charset=utf-8");
    expect(file.text).toBe(`player,last_day\n'=u_1,${dateOf(Date.now())}\nu_2,${dateOf(Date.now())}\n`);
    expect((await page(owner, "GET", `/${app}/segments/gone/csv`)).body.error).toBe("unknown_segment");
    const { results } = await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND (what LIKE 'segment%' OR what LIKE 'setup%') ORDER BY id").bind(app).all<{ what: string }>();
    expect(results.map(({ what }) => what)).toEqual(["setup.save +currency:coins +segment:rich", "segment.file rich", "setup.save ~names", "segment.file rich"]);
    // Once a value names a segment, a member and their agent change nothing about who gets it.
    expect((await page(owner, "POST", `/${app}/setup`, { config: [{ key: "shop", value: "open", for: [{ segment: "rich", value: "vip" }] }] })).body.saved).toBe(true);
    await role("member");
    await env.DB.prepare("UPDATE agent_studio SET workspace = ? WHERE user = (SELECT id FROM user WHERE email = ?)").bind(row.workspace, guest.email).run();
    for (const change of [{ ...RICH, when: { all: [["balance.coins", ">=", 0]] } }, { ...RICH, off: true }]) {
      expect((await page(guest, "POST", `/${app}/setup`, { segments: [change] })).body.error).toBe("not_allowed");
      expect((await other.use("save_setup", { app, segments: [change] })).body.error).toBe("not_allowed");
    }
    expect((await other.use("save_setup", { app, segments: [], complete: true, currencies: COINS.currencies })).body.error).toBe("not_allowed");
    expect((await page(guest, "POST", `/${app}/setup`, { segments: [{ ...RICH, title: "Richest" }] })).body.saved).toBe(true);
    await page(owner, "POST", `/${app}/setup`, { segments: [RICH] });
    // The page of a player says which ones they are in.
    expect((await page(owner, "POST", `/${app}/players/find`, { player: "u_2" })).body).toMatchObject({ segments: ["Rich"] });
  });
});
