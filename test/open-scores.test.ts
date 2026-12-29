import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AppObject, appObject } from "../worker/app-object";
import { openBy, toNextHour } from "../worker/app-object/day";
import { type Actor, createApp } from "../worker/apps";
import { addPublicKey, revokePublicKey, sealGuest } from "../worker/public-keys";
import { REASONS } from "../worker/reasons";
import { madeStudio, secretFor } from "./agent";
import { limitRows } from "./room";

/* A game without a server, from its first call to its last: worker/calls/guests.ts. */

const GAME = "https://game.example";
const actor = (workspace: string): Actor => ({ user: `owner of ${workspace}`, workspace, role: "owner" });
/** A board that takes scores from the game itself, one that adds them up, and one that only the server writes to. */
const BOARDS = [
  { key: "g", title: "Game", mode: "best", public: true, most: 1000, run_code: true, least_seconds: 5, unchecked: true },
  { key: "t", title: "All rounds", mode: "total", most: 1000, run_code: true, least_seconds: 5, unchecked: true },
  { key: "s", title: "Server", mode: "best", public: true },
];

type Sent = { method?: string; bearer?: string; body?: unknown; headers?: Record<string, string> };
const ask = async (path: string, { method = "GET", bearer, body, headers = {} }: Sent = {}) => {
  const res = await exports.default.fetch(`https://scoreroost.test/v1${path}`, {
    method,
    headers: { ...(bearer !== undefined && { Authorization: `Bearer ${bearer}` }), ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, body: (text ? JSON.parse(text) : null) as any };
};

async function newApp(workspace: string, boards: object[] = BOARDS) {
  await madeStudio(workspace);
  const app = (await createApp(env.DB, actor(workspace), "Game"))!;
  const secret = await secretFor(actor(workspace), app);
  if (boards.length) expect((await ask("/boards", { method: "POST", bearer: secret, body: { boards } })).body.saved).toBe(true);
  const { key } = (await addPublicKey(env.DB, actor(workspace), app, { name: "website", origins: [GAME] })) as { key: string };
  return { app, secret, key, workspace };
}
type Made = Awaited<ReturnType<typeof newApp>>;

/** One call of a game. */
const game = ({ key }: Made, path: string, sent: Sent = {}) => ask(`/public/${key}${path}`, { method: "POST", ...sent });
type Guest = { player: string; secret: string };
const start = async (made: Made) => (await game(made, "/players", { body: {} })).body as Guest;
let keys = 0;
const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);
const run = async (made: Made, { secret }: Guest, board = "g") => (await game(made, "/runs", { bearer: secret, body: { board } })).body.run as string;
const send = (made: Made, { secret }: Guest, scores: unknown, key = `round-${++keys}`) => game(made, "/events", { bearer: secret, body: { scores }, headers: { "Idempotency-Key": key } });
/** A whole round: a run, ten seconds of play, and the score. */
const round = async (made: Made, guest: Guest, score: number, board = "g") => {
  const code = await run(made, guest, board);
  later(10);
  return send(made, guest, [{ board, score, run: code }]);
};

/** The board as the developer's server sees it. */
const top = async ({ secret }: Made, board = "g") => (await ask(`/boards/${board}/top`, { bearer: secret })).body.list as { player: string; score: number }[];
const players = ({ app }: Made) => runInDurableObject(appObject(env, app), ({ store }) => store.all("SELECT 1 FROM player").length);
/** So that a test starts at a limit and never fills a real one. */
const used = ({ app }: Made, column: "rows_written" | "open_calls" | "open_players", n: number) =>
  runInDurableObject(appObject(env, app), ({ store }) => {
    store.all(`INSERT INTO usage_day (day, ${column}) VALUES (?1, ?2) ON CONFLICT DO UPDATE SET ${column} = ?2`, new Date().toISOString().slice(0, 10), n);
  });
/** Every write call of a game, as the given guest would make it. */
const writes = (made: Made, { secret }: Guest): [string, () => ReturnType<typeof ask>][] => [
  ["players", () => game(made, "/players", { body: {} })],
  ["runs", () => game(made, "/runs", { bearer: secret, body: { board: "g" } })],
  ["events", () => game(made, "/events", { bearer: secret, body: { scores: [{ board: "g", score: 1 }] }, headers: { "Idempotency-Key": "w" } })],
  ["move-code", () => game(made, "/move-code", { bearer: secret, body: {} })],
  ["moves", () => game(made, "/moves", { body: { code: "AAAAAAAA" } })],
  ["player", () => game(made, "/player", { method: "DELETE", bearer: secret })],
];

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Far ahead: the alarm of an object goes by the real clock, and one that is due would run in the middle of a test and write rows.
  vi.setSystemTime(Date.parse("2036-12-23T12:30:00Z"));
});
afterAll(() => vi.useRealTimers());
afterEach(() => vi.restoreAllMocks());

describe("a game without a server", () => {
  it("starts a guest, counts a score, moves to a new device and deletes", async () => {
    const made = await newApp("whole");
    const guest = await start(made);
    expect(guest).toEqual({ player: expect.stringMatching(/^open-[A-Za-z0-9_-]{22}$/), secret: expect.stringMatching(/^sr_ps_[A-Za-z0-9_-]{60,}$/) });
    const said = await round(made, guest, 700);
    expect([said.status, said.body, said.headers.get("Cache-Control")]).toEqual([200, { duplicate: false, scores: [{ board: "g", period: "", result: "counted" }] }, "no-store"]);

    // The token shows their own place on the public board. The board says that nobody checked its scores.
    const token = await game(made, "/player-tokens", { bearer: guest.secret, body: {} });
    expect(token.body).toEqual({ token: expect.stringMatching(/^sr_pt_/), expires_at: new Date(Date.now() + 3_600_000).toISOString() });
    const view = await ask(`/public/${made.key}/boards/g/view`, { bearer: token.body.token });
    expect(view.body).toMatchObject({ unchecked: true, of: 1, place: 1, list: [{ score: 700, me: true }] });
    expect(view.text).not.toContain(guest.player);

    const code = (await game(made, "/move-code", { bearer: guest.secret, body: {} })).body;
    expect(code).toEqual({ code: expect.stringMatching(/^[A-HJ-NP-Z2-9]{8}$/), expires_at: new Date(Date.now() + 600_000).toISOString() });
    const moved = (await game(made, "/moves", { body: { code: ` ${code.code.toLowerCase()} ` } })).body as Guest;
    expect(moved).toEqual({ player: guest.player, secret: expect.stringMatching(/^sr_ps_/) });
    expect(moved.secret).not.toBe(guest.secret);
    expect((await game(made, "/moves", { body: { code: code.code } })).body.error).toBe("wrong_move_code"); // Once.
    for (const [both, score] of [[guest, 701], [moved, 702]] as const) expect((await round(made, both, score)).body.scores[0].result).toBe("counted");

    const gone = await game(made, "/player", { method: "DELETE", bearer: moved.secret });
    expect([gone.status, gone.body]).toEqual([200, { deleted: true }]);
    expect(await top(made)).toEqual([]);
    const { results } = await env.DB.prepare("SELECT hash, at FROM deleted_player WHERE app = ?").bind(made.app.id).all<{ hash: string; at: number }>();
    expect(results).toEqual([{ hash: expect.stringMatching(/^[0-9a-f]{64}$/), at: Date.now() + 300_000 }]);
    for (const secret of [guest.secret, moved.secret]) expect((await game(made, "/runs", { bearer: secret, body: { board: "g" } })).body.error).toBe("bad_player_secret");
    expect(await players(made)).toBe(0);
  });

  it("gives every wrong secret the same answer, and a secret opens no read", async () => {
    const [made, other] = [await newApp("secrets"), await newApp("secrets-other")];
    const [guest, gone, theirs] = [await start(made), await start(made), await start(other)];
    expect((await game(made, "/player", { method: "DELETE", bearer: gone.secret })).body.deleted).toBe(true);
    const token = (await ask("/player-tokens", { method: "POST", bearer: made.secret, body: { player: guest.player } })).body.token;
    await ask("/events", { method: "POST", bearer: made.secret, body: { player: "u_1", occurred_at: new Date().toISOString(), scores: [{ board: "s", score: 1 }] }, headers: { "Idempotency-Key": "k" } });
    const middle = guest.secret.length >> 1;
    const wrong: Record<string, string | undefined> = {
      nothing: undefined,
      empty: "",
      junk: "sr_ps_junk",
      changed: `${guest.secret.slice(0, middle)}${guest.secret[middle] === "A" ? "B" : "A"}${guest.secret.slice(middle + 1)}`,
      cut: guest.secret.slice(0, -2),
      "another app": theirs.secret,
      "a deleted player": gone.secret,
      "a player of the server": sealGuest(made.app.id, "u_1"),
      "a player token of the server": token,
      "the secret key": made.secret,
      "the public key": made.key,
    };
    const same = JSON.stringify({ error: "bad_player_secret", message: REASONS.bad_player_secret });
    for (const [what, bearer] of Object.entries(wrong)) {
      for (const [path, sent] of [
        ["/player-tokens", { body: {} }],
        ["/runs", { body: { board: "g" } }],
        ["/events", { body: { scores: [{ board: "g", score: 1 }] }, headers: { "Idempotency-Key": "wrong" } }],
        ["/move-code", { body: {} }],
        ["/player", { method: "DELETE" }],
      ] as [string, Sent][]) {
        const { status, text, headers } = await game(made, path, { ...sent, bearer });
        expect([status, text, headers.get("Cache-Control")], `${what} ${path}`).toEqual([401, same, "no-store"]);
      }
    }
    // Nothing happened to anybody.
    expect([await players(made), await players(other)]).toEqual([2, 1]);

    for (const path of [`/public/${made.key}/boards/g/view`, `/public/${made.key}/progress`]) expect((await ask(path, { bearer: guest.secret })).body.error).toBe("bad_player_token");
    for (const path of ["/boards", "/players/u_1"]) expect((await ask(path, { bearer: guest.secret })).body.error).toBe("bad_key");
    // A player token reads, and sends nothing: not even one for the guest themself.
    expect((await game(made, "/runs", { bearer: token, body: { board: "g" } })).body.error).toBe("bad_player_secret");
  });

  it("never opens a player of the developer's server, and leaves their code unused", async () => {
    const made = await newApp("server-code");
    await ask("/events", { method: "POST", bearer: made.secret, body: { player: "u_1", occurred_at: new Date().toISOString(), scores: [{ board: "s", score: 5 }] }, headers: { "Idempotency-Key": "k" } });
    for (const kind of ["move", "recovery"]) {
      const { code } = (await ask("/players/u_1/move-code", { method: "POST", bearer: made.secret, body: { kind } })).body;
      const refused = await game(made, "/moves", { body: { code } });
      expect([refused.status, refused.body]).toEqual([404, { error: "wrong_move_code", message: REASONS.wrong_move_code }]);
      expect((await ask("/move-code", { method: "POST", bearer: made.secret, body: { code } })).body).toEqual({ player: "u_1" });
    }
  });

  /** What the game itself may move, and beside each one its checked twin on the same action, with everything that an action can pay. */
  const FAKED = {
    streaks: [
      { key: "mine", title: "Mine", on: "go", freezes: { max: 2 }, unchecked: true },
      { key: "ours", title: "Ours", on: "go", freezes: { max: 2 } },
    ],
    currencies: [{ key: "coins", title: "Coins", earn: [{ on: "go", each: 5 }] }],
    goals: [
      { key: "three", title: "Three", steps: [{ on: "go", count: 3 }], unchecked: true, freeze: "mine" },
      { key: "checked", title: "Checked", steps: [{ on: "go", count: 1 }], gives: [{ currency: "coins", amount: 9 }], freeze: "ours" },
      { key: "all", title: "All", steps: [{ on: "go", count: 1 }], for: "everyone" },
    ],
    counters: [{ key: "times", title: "Times" }],
    leagues: [{ key: "weekly", title: "Weekly", on: "go", tiers: ["One", "Two"] }],
    rules: [{ key: "adds", title: "Adds", on: "go", do: [{ add: "times", amount: 1 }] }],
  };
  const setUp = async (made: Made, body: object) => (await ask("/setup", { method: "POST", bearer: made.secret, body })).body;
  const does = (made: Made, { secret }: Guest, body: object, key = `did-${++keys}`) => game(made, "/events", { bearer: secret, body, headers: { "Idempotency-Key": key } });
  const go = { actions: [{ name: "go" }] };

  it("sends the actions of an unchecked streak and achievement, and nothing that is checked moves", async () => {
    const made = await newApp("faked", []);
    // Nothing takes anything from a game yet, so no guest starts. One unchecked streak is enough.
    expect((await game(made, "/players", { body: {} })).body.error).toBe("unknown_board");
    expect(await setUp(made, FAKED)).toMatchObject({ saved: true });
    const guest = await start(made);
    const first = await does(made, guest, { ...go, utc_offset: 60 }, "same");
    expect(first).toMatchObject({ status: 200, body: { duplicate: false, streaks: [{ streak: "mine", unchecked: true, run: 1 }], goals: [] } });
    expect((await does(made, guest, go, "same")).body.duplicate).toBe(true);
    const third = await does(made, guest, { actions: [{ name: "go", amount: 2 }] });
    expect(third.body).toMatchObject({ streaks: [{ streak: "mine", freezes: 1 }], goals: [{ goal: "three", level: 1, unchecked: true }] });
    expect(JSON.stringify(third.body)).not.toMatch(/ours|"checked"|coins|weekly/);

    const read = (await ask(`/players/${guest.player}/progress`, { bearer: made.secret })).body;
    const of = (list: string, field: string, key: string) => read[list].find((one: any) => one[field] === key);
    expect(of("streaks", "streak", "mine")).toMatchObject({ run: 1, unchecked: true });
    expect(of("streaks", "streak", "ours")).toMatchObject({ run: 0, freezes: 0 });
    expect(of("streaks", "streak", "ours")).not.toHaveProperty("unchecked");
    expect(of("goals", "goal", "checked")).toMatchObject({ level: 0, steps: [{ count: 0 }] });
    expect(of("goals", "goal", "all")).toMatchObject({ level: 0, steps: [{ count: 0 }] });
    expect(of("currencies", "currency", "coins")).toMatchObject({ balance: 0 });
    await runInDurableObject(appObject(env, made.app), ({ store }) => {
      for (const table of ["balance", "ledger", "flow", "counter", "seat", "rank", "ran", "shared", "event_log"]) expect(store.all(`SELECT 1 FROM ${table}`), table).toEqual([]);
    });

    // The player's own page and the public list say it too, and never the id.
    const token = (await game(made, "/player-tokens", { bearer: guest.secret, body: {} })).body.token;
    const open = await ask(`/public/${made.key}/progress`, { bearer: token });
    expect(open.body.goals.find(({ goal }: any) => goal === "three")).toMatchObject({ unchecked: true, level: 1 });
    expect(open.text).not.toContain(guest.player);
    const list = (await ask("/catalog", { bearer: made.secret })).text;
    expect(list.match(/"unchecked":true/g)).toHaveLength(2);

    // The developer's own server moves all of them.
    const server = await ask("/events", { method: "POST", bearer: made.secret, body: { player: guest.player, occurred_at: new Date().toISOString(), ...go }, headers: { "Idempotency-Key": "server" } });
    expect(server.body.streaks.map(({ streak }: any) => streak)).toEqual(["mine", "ours"]);
    expect(server.body.goals.map(({ goal }: any) => goal)).toContain("checked");
  });

  it("cannot use up a key that the server will send, so a purchase still costs", async () => {
    const made = await newApp("faked-keys", []);
    expect(await setUp(made, FAKED)).toMatchObject({ saved: true });
    const guest = await start(made);
    const pay = (amount: number, key: string) => ask(`/players/${guest.player}/points`, { method: "POST", bearer: made.secret, body: { currency: "coins", amount, reason: "sword" }, headers: { "Idempotency-Key": key } });
    const event = (key: string) => ask("/events", { method: "POST", bearer: made.secret, body: { player: guest.player, occurred_at: new Date().toISOString(), ...go }, headers: { "Idempotency-Key": key } });
    await pay(100, "gift");
    for (const key of ["buy-1", "sent-1"]) expect((await does(made, guest, go, key)).body.duplicate).toBe(false);
    expect((await pay(-100, "buy-1")).body).toMatchObject({ duplicate: false });
    expect((await event("sent-1")).body).toMatchObject({ duplicate: false });
    // Each side still counts its own key once.
    expect((await does(made, guest, go, "buy-1")).body.duplicate).toBe(true);
    expect((await pay(-100, "buy-1")).body.duplicate).toBe(true);
    // The other way round: a key of the server takes nothing from the game.
    expect((await does(made, guest, go, "gift")).body.duplicate).toBe(false);
    const read = (await ask(`/players/${guest.player}/progress`, { bearer: made.secret })).body;
    expect(read.goals.find(({ goal }: any) => goal === "three").steps[0].count).toBe(3); // Never past what it needs.
    const { event_keys } = (await game(made, "/player", { method: "GET", bearer: guest.secret })).body;
    expect(event_keys.map(({ key }: any) => key)).toEqual(expect.arrayContaining(["buy-1", "game buy-1", "game gift"]));
  });

  it("refuses an action that nothing unchecked counts, whole, and any after the mark or the thing is off", async () => {
    const made = await newApp("faked-off", BOARDS);
    expect(await setUp(made, { ...FAKED, currencies: [{ key: "coins", title: "Coins", earn: [{ on: "win", each: 5 }] }] })).toMatchObject({ saved: true });
    const [guest, other] = [await start(made), await start(await newApp("faked-other"))];
    const code = await run(made, guest);
    later(10);
    // The score beside it is not kept either, so its run still works.
    expect((await does(made, guest, { scores: [{ board: "g", score: 5, run: code }], actions: [{ name: "go" }, { name: "win" }] })).body).toMatchObject({ error: "unknown_action", action: "win" });
    expect(await top(made)).toEqual([]);
    expect((await does(made, guest, { scores: [{ board: "g", score: 5, run: code }], ...go })).body).toMatchObject({ scores: [{ result: "counted" }], streaks: [{ run: 1 }] });
    expect((await does(made, other, go)).body.error).toBe("bad_player_secret");

    const [mine, , three] = [FAKED.streaks[0]!, 0, FAKED.goals[0]!];
    await setUp(made, { streaks: [{ ...mine, unchecked: false }] });
    // The achievement still takes it, and the streak does not.
    expect((await does(made, guest, go)).body.streaks).toEqual([]);
    expect(await setUp(made, { goals: [{ ...three, unchecked: false }] })).toMatchObject({ saved: true });
    expect((await does(made, guest, go)).body.error).toBe("unknown_action");
    const read = (await ask(`/players/${guest.player}/progress`, { bearer: made.secret })).body;
    // What was reached stays, and says where it came from.
    expect(read.streaks[0]).toMatchObject({ streak: "mine", run: 1, unchecked: true });
    expect(read.goals[0]).toMatchObject({ goal: "three", steps: [{ count: 2 }], unchecked: true });
    expect((await setUp(made, { goals: [{ ...three, unchecked: false, off: true }] })).saved).toBe(true);
  });

  it("keeps the actions of games within their own share of the day, and tells nothing of a restricted player", async () => {
    const made = await newApp("faked-share", []);
    expect(await setUp(made, FAKED)).toMatchObject({ saved: true });
    const guest = await start(made);
    await ask(`/players/${guest.player}/restricted`, { method: "PUT", bearer: made.secret, body: { on: true } });
    expect((await does(made, guest, go)).body.error).toBe("player_restricted");
    await ask(`/players/${guest.player}/restricted`, { method: "PUT", bearer: made.secret, body: { on: false } });
    expect((await does(made, guest, go)).status).toBe(200);
    await used(made, "open_calls", 1e9);
    expect((await does(made, guest, go)).body.error).toBe("games_share_used");
    expect((await ask("/events", { method: "POST", bearer: made.secret, body: { player: "u_1", occurred_at: new Date().toISOString(), ...go }, headers: { "Idempotency-Key": "s" } })).status).toBe(200);
  });

  it("takes only the words of its own body", async () => {
    const made = await newApp("fields");
    const guest = await start(made);
    const code = await run(made, guest);
    later(10);
    const score = { board: "g", score: 1, run: code };
    const head = { "Idempotency-Key": "fields" };
    const events = (body: unknown, headers: Record<string, string> = head) => game(made, "/events", { bearer: guest.secret, body, headers });
    const extra = { player: "u_1", occurred_at: new Date().toISOString(), look: { a: 1 }, name: "Ann", show: { a: 1 }, segment: "PT", version: 1, tiebreak: 1, period: "2026-12-23", guest: false, key: "k" };
    for (const [field, value] of Object.entries(extra)) {
      for (const body of [{ scores: [score], [field]: value }, ...(field === "guest" ? [] : [{ scores: [{ ...score, [field]: value }] }])]) {
        expect((await events(body)).body.error, field).toBe("bad_request");
      }
    }
    // The player's own day is for a streak, never for a score. An action that nothing marked counts is refused whole.
    expect((await events({ scores: [{ ...score, utc_offset: 0 }] })).body.error).toBe("bad_request");
    expect((await events({ scores: [score], actions: [{ name: "go" }] })).body).toMatchObject({ error: "unknown_action", action: "go" });
    expect((await events({ actions: [{ name: "go", player: "u_1" }] })).body.error).toBe("bad_request");
    for (const body of [{}, { utc_offset: 0 }, { actions: [] }, { actions: ["a", "b", "c", "d"].map((name) => ({ name })) }, { scores: [] }, { scores: [score, score, score, score] }, { scores: [{ ...score, score: 1.5 }] }, "{", undefined]) expect((await events(body)).body.error).toBe("bad_request");
    for (const headers of [{}, { "Idempotency-Key": "" }] as Record<string, string>[]) expect(await events({ scores: [score] }, headers)).toMatchObject({ status: 400, body: { error: "bad_request", issues: [{ field: "Idempotency-Key" }] } });
    expect((await events("x".repeat(400 * 1024 + 1))).status).toBe(413); // Room for the proofs of signed scores.

    const others: [string, object, string?][] = [
      ["/players", { player: "me" }],
      ["/players", { guest: true }],
      ["/player-tokens", { player: "u_1" }, guest.secret],
      ["/player-tokens", { minutes: 1440 }, guest.secret],
      ["/runs", { board: "g", player: "u_1" }, guest.secret],
      ["/move-code", { kind: "recovery" }, guest.secret],
      ["/moves", { code: "AAAAAAAA", player: "u_1" }],
    ];
    for (const [path, body, bearer] of others) expect((await game(made, path, { body, bearer })).body.error, `${path} ${JSON.stringify(body)}`).toBe("bad_request");
    for (const path of ["/players", "/moves"]) expect((await game(made, path, { body: "x".repeat(4 * 1024 + 1) })).status).toBe(413);
    // None of it did anything: the run code is still good.
    expect([await players(made), await top(made)]).toEqual([1, []]);
    expect((await events({ scores: [score] })).body.scores[0].result).toBe("counted");
  });

  it("finds only boards with `unchecked`, and takes no guest without one", async () => {
    const made = await newApp("marked");
    const guest = await start(made);
    for (const said of [await game(made, "/runs", { bearer: guest.secret, body: { board: "s" } }), await send(made, guest, [{ board: "s", score: 1 }]), await send(made, guest, [{ board: "none", score: 1 }])]) {
      expect([said.status, said.body.error]).toEqual([404, "unknown_board"]);
    }
    expect(await top(made, "s")).toEqual([]);
    const without = await newApp("unmarked", [BOARDS[2]!]);
    expect(await game(without, "/players", { body: {} })).toMatchObject({ status: 404, body: { error: "unknown_board" } });
    expect(await players(without)).toBe(0);
  });

  it("counts the same key once, and a guest sends no more than the board takes", async () => {
    const made = await newApp("twice");
    const guest = await start(made);
    const code = await run(made, guest, "t");
    later(10);
    const first = await send(made, guest, [{ board: "t", score: 40, run: code }], "once");
    const again = await send(made, guest, [{ board: "t", score: 40, run: code }], "once");
    expect([first.body.scores[0].result, again.body]).toEqual(["counted", { duplicate: true }]);
    expect((await top(made, "t"))[0]!.score).toBe(40);
    expect((await send(made, guest, [{ board: "t", score: 40, run: code }])).body.scores[0]).toMatchObject({ result: "refused", reason: "run_used" });
    expect((await send(made, guest, [{ board: "t", score: 40 }])).body.scores[0].reason).toBe("run_missing");
    expect((await round(made, guest, 1001)).body.scores[0].reason).toBe("out_of_range");
    const quick = await run(made, guest);
    expect((await send(made, guest, [{ board: "g", score: 1, run: quick }])).body.scores[0].reason).toBe("too_fast");
  });

  it("lets only the websites of the key write, and tells a browser what it may send", async () => {
    const made = await newApp("sites");
    for (const origin of ["https://evil.example", `${GAME}.evil.example`, "null"]) {
      const { status, body, headers } = await game(made, "/players", { body: {}, headers: { Origin: origin } });
      expect([status, body.error, headers.get("Access-Control-Allow-Origin")], origin).toEqual([403, "origin_not_allowed", null]);
    }
    expect(await players(made)).toBe(0);
    const from = await game(made, "/players", { body: {}, headers: { Origin: GAME } });
    expect([from.status, from.headers.get("Access-Control-Allow-Origin"), from.headers.get("Access-Control-Expose-Headers"), from.headers.get("Access-Control-Allow-Credentials")]).toEqual([200, GAME, "Retry-After", null]);
    // A refusal that the page's code has to read.
    const refused = await game(made, "/runs", { bearer: "sr_ps_wrong", body: { board: "g" }, headers: { Origin: GAME } });
    expect([refused.body.error, refused.headers.get("Access-Control-Allow-Origin")]).toEqual(["bad_player_secret", GAME]);

    for (const path of ["/players", "/player-tokens", "/runs", "/events", "/move-code", "/moves", "/player"]) {
      const asked = await game(made, path, { method: "OPTIONS", headers: { Origin: GAME, "Access-Control-Request-Method": path === "/player" ? "DELETE" : "POST" } });
      expect([asked.status, Object.fromEntries(asked.headers)], path).toEqual([204, expect.objectContaining({ "access-control-allow-origin": GAME, "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS", "access-control-allow-headers": "Authorization, Content-Type, Idempotency-Key, Game-Version", vary: "Origin" })]);
      expect((await game(made, path, { method: "OPTIONS", headers: { Origin: "https://evil.example" } })).status).toBe(403);
    }
    // The wrong method, and a call that there is not.
    for (const [method, path] of [["GET", "/players"], ["PUT", "/events"], ["POST", "/player"], ["POST", "/boards/g/top"], ["POST", "/import"]] as const) {
      expect((await game(made, path, { method })).status, `${method} ${path}`).toBe(404);
    }
  });

  it("stops with the app, with the key, and while we take no new data", async () => {
    const made = await newApp("stops");
    const guest = await start(made);
    // A player may delete themselves in an app that is stopped too. So each round of calls has a guest of its own.
    const leaving = [await start(made), await start(made), await start(made)];
    const answers = async (who = guest) => Object.fromEntries(await Promise.all(writes(made, who).map(async ([name, call]) => [name, (await call()).body.error])));
    const every = (error: string) => Object.fromEntries(writes(made, guest).map(([name]) => [name, error]));
    const butLeaving = (error: string) => ({ ...every(error), player: undefined });

    await env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES ('intake', 'off')").run();
    expect(await answers(leaving[0])).toEqual(butLeaving("closed_for_now"));
    expect((await writes(made, guest)[0]![1]()).headers.get("Retry-After")).toBe("300");
    // What only reads goes on.
    expect((await game(made, "/player-tokens", { bearer: guest.secret, body: {} })).status).toBe(200);
    expect((await ask(`/public/${made.key}/boards/g/top`)).status).toBe(200);
    await env.DB.prepare("DELETE FROM ops_setting WHERE name = 'intake'").run();

    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(made.app.id).run();
    expect(await answers(leaving[1])).toEqual(butLeaving("suspended"));
    await env.DB.prepare("UPDATE app SET status = 'restoring' WHERE id = ?").bind(made.app.id).run();
    expect(await answers()).toEqual(every("closed_for_now"));
    await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = ?").bind(made.app.id).run();
    await env.DB.prepare("UPDATE workspace SET frozen = 1 WHERE id = ?").bind(made.workspace).run();
    expect(await answers(leaving[2])).toEqual(butLeaving("suspended"));
    await env.DB.prepare("UPDATE workspace SET frozen = NULL WHERE id = ?").bind(made.workspace).run();
    await revokePublicKey(env.DB, actor(made.workspace), made.app, made.key);
    expect(await answers()).toEqual(every("bad_public_key"));
    expect(await players(made)).toBe(1);
  });

  it("counts a visitor, then the guest, then all of the app, and junk only the visitor", async () => {
    const made = await newApp("limits");
    const guest = await start(made);
    const id = made.app.id;
    const counted: string[] = [];
    let full = "";
    for (const name of ["LIMIT_OPEN", "LIMIT_VISITOR", "LIMIT_PLAYER", "LIMIT_PLAYERS", "LIMIT_PUBLIC"] as const) {
      vi.spyOn(env[name], "limit").mockImplementation(async ({ key }) => (counted.push(`${name} ${key}`), { success: name !== full }));
    }
    const from = { "CF-Connecting-IP": "2001:db8:1:ab02:3:4:5:6" };
    const counts = async (path: string, sent: Sent = {}) => {
      counted.length = 0;
      await game(made, path, { ...sent, headers: from });
      return [...counted];
    };
    const visitor = `LIMIT_VISITOR send ${id} 2001:db8:1:ab`;
    const own = [visitor, `LIMIT_PLAYER send ${id} ${guest.player}`];
    // A new player is dear: a whole IPv6 site counts as one.
    expect(await counts("/players", { body: {} })).toEqual([`LIMIT_OPEN new ${id} 2001:db8:1`]);
    expect(await counts("/moves", { body: { code: "AAAAAAAA" } })).toEqual([`LIMIT_OPEN move ${id} 2001:db8:1`, `LIMIT_PUBLIC ${id} move`]);
    for (const path of ["/runs", "/events", "/move-code", "/player-tokens"]) expect(await counts(path, { bearer: guest.secret, body: {} }), path).toEqual([...own, `LIMIT_PLAYERS ${id} sends guests`]);
    expect(await counts("/saves", { method: "GET", bearer: guest.secret })).toEqual([`LIMIT_VISITOR parts ${id} 2001:db8:1:ab`, own[1], expect.stringMatching(/^LIMIT_PUBLIC .* guests$/)]); // Only the calls above have the high number, and a count of the address that nothing else uses up.
    expect((await counts("/push", { method: "GET", bearer: guest.secret })).at(-1)).toBe(`LIMIT_PLAYERS ${id} push reads guests`); // Each game asks when it starts.
    expect(await counts("/runs", { bearer: "sr_ps_junk", body: { board: "g" } })).toEqual([visitor]);

    const slow = async (path: string, sent: Sent) => {
      const { status, body, headers } = await game(made, path, sent);
      return [status, body.error, headers.get("Retry-After")];
    };
    const refused = [429, "slow_down", expect.stringMatching(/^([67]\d|8\d|90)$/)];
    full = "LIMIT_PLAYER";
    expect(await slow("/runs", { bearer: guest.secret, body: { board: "g" } })).toEqual(refused);
    full = "LIMIT_PUBLIC";
    expect(await slow("/moves", { body: { code: "AAAAAAAA" } })).toEqual(refused);
    expect((await game(made, "/runs", { bearer: guest.secret, body: { board: "g" } })).status).toBe(200); // A flood of anything else does not stop the scores.
    full = "LIMIT_PLAYERS";
    expect(await slow("/runs", { bearer: guest.secret, body: { board: "g" } })).toEqual(refused);
    full = "LIMIT_VISITOR";
    expect(await slow("/runs", { bearer: guest.secret, body: { board: "g" } })).toEqual(refused);
    full = "LIMIT_OPEN";
    expect(await slow("/players", { body: {} })).toEqual(refused);
    expect(await slow("/moves", { body: { code: "AAAAAAAA" } })).toEqual(refused);
    expect(await players(made)).toBe(2);
    // What all guests send does not hold up one who leaves.
    full = "LIMIT_PLAYERS";
    expect(await counts("/player", { method: "DELETE", bearer: guest.secret })).toHaveLength(2);
    expect(await players(made)).toBe(1);
  });

  it("says when to try again, once the games' part of the day is used", async () => {
    const made = await newApp("shares");
    const guest = await start(made);
    const code = await run(made, guest);
    later(10);
    const wait = () => String(toNextHour(Date.now()));
    await used(made, "open_players", 1e9);
    const full = await game(made, "/players", { body: {} });
    expect([full.status, full.body.error, full.headers.get("Retry-After")]).toEqual([429, "no_new_players", wait()]);
    await used(made, "open_calls", 1e9);
    const share = await send(made, guest, [{ board: "g", score: 9, run: code }], "held");
    expect([share.status, share.body.error, share.headers.get("Retry-After")]).toEqual([429, "games_share_used", wait()]);
    expect((await game(made, "/moves", { body: { code: "AAAAAAAA" } })).body.error).toBe("wrong_move_code"); // It writes nothing, so it needs no share.
    // The developer's own server goes on.
    expect((await ask("/events", { method: "POST", bearer: made.secret, body: { player: "u_1", occurred_at: new Date().toISOString(), scores: [{ board: "s", score: 1 }] }, headers: { "Idempotency-Key": "k" } })).status).toBe(200);
    await used(made, "open_calls", 0);
    expect((await send(made, guest, [{ board: "g", score: 9, run: code }], "held")).body.scores[0].result).toBe("counted");
    await used(made, "rows_written", 1e9);
    expect((await send(made, guest, [{ board: "g", score: 1 }])).body.error).toBe("over_budget");
    // No share and no budget stops a deletion.
    await used(made, "open_calls", 1e9);
    expect((await game(made, "/player", { method: "DELETE", bearer: guest.secret })).body).toEqual({ deleted: true });
  });

  it("keeps a guest until D1 has the deletion, and writes no secret and no id to the log", async () => {
    const made = await newApp("half");
    const guest = await start(made);
    const said = [vi.spyOn(console, "error"), vi.spyOn(console, "log"), vi.spyOn(console, "warn")].map((spy) => spy.mockImplementation(() => {}));
    await env.DB.exec("ALTER TABLE deleted_player RENAME TO away");
    const failed = await game(made, "/player", { method: "DELETE", bearer: guest.secret });
    await env.DB.exec("ALTER TABLE away RENAME TO deleted_player");
    const logged = JSON.stringify(said.flatMap((spy) => spy.mock.calls));
    expect([failed.status, failed.body.error, await players(made)]).toEqual([500, "internal", 1]);
    expect(logged).toContain("/v1/public/:key/player");
    for (const word of [guest.player, guest.secret.slice(6), made.key]) {
      expect(logged).not.toContain(word);
      expect(failed.text).not.toContain(word);
    }
    // Sent again, it finishes.
    expect((await game(made, "/player", { method: "DELETE", bearer: guest.secret })).body).toEqual({ deleted: true });
    expect(await players(made)).toBe(0);
  });

  /** The counts of today, as the object wrote them. */
  const counts = ({ app }: Made) =>
    runInDurableObject(appObject(env, app), ({ store }) => store.all<{ events: number; open_calls: number; open_players: number; rows_written: number }>("SELECT events, open_calls, open_players, rows_written FROM usage_day")[0]!);
  const deletedInD1 = ({ app }: Made) => env.DB.prepare("SELECT count(*) AS n FROM deleted_player WHERE app = ?").bind(app.id).first<number>("n");
  const leave = (made: Made, { secret }: Guest) => game(made, "/player", { method: "DELETE", bearer: secret });
  const many = <T>(times: number, call: (i: number) => Promise<T>) => Promise.all(Array.from({ length: times }, (_, i) => call(i)));
  const unlimited = () => {
    for (const name of ["LIMIT_OPEN", "LIMIT_VISITOR", "LIMIT_PLAYER", "LIMIT_PLAYERS", "LIMIT_PUBLIC"] as const) vi.spyOn(env[name], "limit").mockResolvedValue({ success: true });
  };

  it("counts one deletion once, however many calls ask for it at the same moment", async () => {
    unlimited();
    const made = await newApp("at-once");
    const guest = await start(made);
    await round(made, guest, 5);
    const before = await counts(made);
    const said = await many(40, () => leave(made, guest));
    expect(said.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(said.filter(({ body }) => body.error === "bad_player_secret")).toHaveLength(39);
    // It is a call of a game, and no event: guests who all leave on one day must not use up the part of the developer's server.
    const after = await counts(made);
    expect(after.events).toBe(before.events);
    expect(after.open_calls - before.open_calls).toBe(after.rows_written - before.rows_written);
    expect(after.open_calls).toBeGreaterThan(before.open_calls);
    // A call for a guest who is gone writes nothing: not in the object, and not in D1.
    await env.DB.exec("DELETE FROM deleted_player");
    const written = await counts(made);
    expect((await leave(made, guest)).body.error).toBe("bad_player_secret");
    expect([await counts(made), await deletedInD1(made)]).toEqual([written, 0]);
  });

  it("lets a guest ask again when the deletion fails after D1 has its line", async () => {
    const made = await newApp("after-d1");
    const guest = await start(made);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = vi.spyOn(AppObject.prototype, "eraseGuest").mockRejectedValueOnce(new Error("broken"));
    expect((await leave(made, guest)).status).toBe(500);
    expect(broken).toHaveBeenCalled();
    expect([await players(made), await deletedInD1(made)]).toEqual([1, 1]);
    expect((await leave(made, guest)).body).toEqual({ deleted: true });
    expect(await players(made)).toBe(0);
  });

  it("never goes over the share of the games, however many calls come at the same moment", async () => {
    unlimited();
    const made = await newApp("flood");
    await limitRows(made.app.id, 30_000); // 21,000 of them for strangers.
    const guest = await start(made);
    const code = await run(made, guest);
    later(10);
    const share = openBy(8400, Date.now()); // 40% of the rows of strangers, as far as it is open now.
    const head = (i: number) => ({ "Idempotency-Key": `flood-${i}` });
    const calls: [string, (i: number) => ReturnType<typeof ask>][] = [
      ["players", () => game(made, "/players", { body: {} })],
      ["runs", () => game(made, "/runs", { bearer: guest.secret, body: { board: "g" } })],
      ["events", (i) => game(made, "/events", { bearer: guest.secret, body: { scores: [{ board: "g", score: 1, run: code }] }, headers: head(i) })],
      ["move-code", () => game(made, "/move-code", { bearer: guest.secret, body: {} })],
    ];
    for (const [name, call] of calls) {
      await used(made, "open_calls", share - 1);
      const before = await counts(made);
      const said = await many(20, call);
      expect(said.filter(({ body }) => body.error === "games_share_used"), name).toHaveLength(19);
      const after = await counts(made);
      expect(after.open_calls, name).toBeLessThan(share + 20); // The rows of one call.
      expect(after.open_calls, name).toBeGreaterThanOrEqual(share);
      expect(after.events - before.events, name).toBeLessThanOrEqual(1);
    }
    // New players have a part of their own: 10% of the rows of strangers, 4 for each.
    await used(made, "open_calls", 0);
    const fresh = Math.ceil(openBy(2100, Date.now()) / 4);
    await used(made, "open_players", fresh - 1);
    const said = await many(20, () => game(made, "/players", { body: {} }));
    expect(said.filter(({ body }) => body.error === "no_new_players")).toHaveLength(19);
    expect((await counts(made)).open_players).toBe(fresh);
  });
});
