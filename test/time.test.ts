import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { dueLines, nextTry, queue, removeEndpoint } from "../worker/app-object/outbox";
import { boardFor, listBoards } from "../worker/app-object/board";
import { creationsLife } from "../worker/app-object/creations";
import { clean } from "../worker/app-object/clean";
import { remove } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { dropOldPeriods } from "../worker/app-object/old-periods";
import { staysFrom } from "../worker/app-object/period";
import { rulesOf, saveRule } from "../worker/app-object/setup";
import { hold, periodTimer, release, setTimer } from "../worker/app-object/timer";
import { top } from "../worker/app-object/view";
import { type Actor, type App, appIn, createApp, createTestApp } from "../worker/apps";
import { backUp, restoreApp } from "../worker/backup";
import { deleteApp } from "../worker/deletion";
import { copyUsage } from "../worker/usage";
import { judge } from "../worker/guard";
import { allowed } from "../worker/webhooks";
import { madeStudio, secretFor } from "./agent";
import { limitRows, room } from "./room";

/*
 * Timers, webhooks and the clock of a test app. The time here is far ahead of the real one, so that no alarm goes off by itself:
 * each test runs the alarm when it wants to.
 */
const AT = Date.parse("2030-06-10T12:00:00Z"); // A Monday.
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const iso = (time: number) => new Date(time).toISOString();

type Post = { url: string; method: string; redirect: string; signal: AbortSignal; headers: Record<string, string>; body: string };
let posts: Post[] = [];
/** What the developer's server answers. */
let answer: () => number = () => 204;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AT);
  posts = [];
  answer = () => 204;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    posts.push({ url: String(input), ...(init as Omit<Post, "url">) });
    return new Response(null, { status: answer() });
  });
});
afterEach(() => void vi.restoreAllMocks());
afterAll(() => void vi.useRealTimers());

const actor = (workspace: string): Actor => ({ user: `owner of ${workspace}`, workspace, role: "owner" });

async function withKey(app: App) {
  const key = await secretFor(actor(app.workspace), app);
  const send = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await exports.default.fetch(`https://scoreroost.test/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const object = () => appObject(env, app);
  let events = 0;
  return {
    app,
    send,
    object,
    inside: <Result>(run: (object: AppObject, storage: DurableObjectStorage) => Result | Promise<Result>) => runInDurableObject(object(), (one, state) => run(one, state.storage)),
    alarm: () => runDurableObjectAlarm(object()),
    alarmAt: () => runInDurableObject(object(), (_, state) => state.storage.getAlarm()),
    event: (player: string, more: object = { scores: [{ board: "day", score: 1 }] }) =>
      send("POST", "/events", { player, occurred_at: iso(Date.now()), ...more }, { "Idempotency-Key": `e${player}-${++events}` }),
    hook: (url = "https://game.example/hook", list = ["period.closed", "streak.at_risk", "goal.done", "level.up"]) => send("POST", "/webhooks", { url, events: list }),
  };
}
type Made = Awaited<ReturnType<typeof withKey>>;

async function newApp(workspace: string, name = "Game") {
  await madeStudio(workspace);
  return withKey((await createApp(env.DB, actor(workspace), name))!);
}

const BOARD = { key: "day", title: "Day", mode: "best", period: "day", closes_after: 60 };
const SETUP = {
  boards: [BOARD],
  streaks: [{ key: "days", title: "Days", on: "go", warn_before: 60 }],
  currencies: [{ key: "xp", title: "XP", levels: { first: 10 }, earn: [{ on: "go", each: 10 }] }],
  goals: [{ key: "once", title: "Once", steps: [{ on: "go", count: 1 }] }],
};
/** The day of AT closes an hour after midnight, and its news goes 5 minutes later. */
const TOLD = Date.parse("2030-06-11T01:05:00Z");
/** A player who does `go` today is warned an hour before tomorrow ends. */
const WARNED = Date.parse("2030-06-11T23:00:00Z");
const GO = { scores: [{ board: "day", score: 5 }], actions: [{ name: "go" }] };

const timers = (made: Made) => made.inside(({ store }) => store.all<{ kind: string; ref: string; due: number }>("SELECT kind, ref, due FROM timer ORDER BY due, kind"));
const outbox = (made: Made) =>
  made.inside(({ store }) => store.all<{ number: number; endpoint: string; kind: string; body: string; state: string; tries: number; due: number | null; status: number | null; ends: number }>("SELECT * FROM outbox ORDER BY number"));
/** A message in the outbox, as a level that a player reached makes one. */
const message = (made: Made, player = "u1") => made.inside(({ store }) => store.change(store.now(), () => queue(store, "level.up", { currency: "xp", title: "XP", player, level: 2 }, store.now())));

describe("the timer of a period", () => {
  it("is set once, at the end plus the late window", async () => {
    const made = await newApp("timer-once");
    await made.send("POST", "/boards", { boards: [BOARD, { key: "all", title: "All", mode: "best" }] });
    for (const player of ["u1", "u2"]) await made.event(player, { scores: ["day", "all"].map((board) => ({ board, score: 1 })) });
    // A board for all time has no period that closes.
    expect(await timers(made)).toEqual([{ kind: "period", ref: "1:2030-06-10", due: TOLD }]);
    // The same one again writes no row.
    const changed = await made.inside(({ store }) =>
      store.change(store.now(), () => {
        periodTimer(store, { id: 1, settings: { period: "day", closes_after: 60 } as never }, "2030-06-10");
        return store.all<{ n: number }>("SELECT changes() AS n")[0]!.n;
      }),
    );
    expect(changed).toBe(0);
  });

  it("is not set by an import of results from long ago", async () => {
    const made = await newApp("timer-old");
    await made.send("POST", "/boards", { boards: [BOARD] });
    await made.hook();
    const entries = [{ player: "u1", occurred_at: "2029-03-01T10:00:00Z", score: 3 }];
    expect((await made.send("POST", "/import", { board: "day", entries })).status).toBe(200);
    expect(await timers(made)).toEqual([]);
    vi.setSystemTime(AT + DAY);
    await made.alarm();
    expect([await outbox(made), posts]).toEqual([[], []]);
  });

  it("tells the first 10 of a period when it closes, and only then", async () => {
    const made = await newApp("timer-closes");
    await made.send("POST", "/boards", { boards: [BOARD] });
    await made.hook();
    for (let i = 1; i <= 12; i++) await made.event(`u${i}`, { scores: [{ board: "day", score: i }] });
    expect((await made.send("PUT", "/players/u11/hidden", { from: "public", by_player: true })).status).toBe(200);
    expect(await made.alarmAt()).toBeLessThanOrEqual(AT + HOUR);
    vi.setSystemTime(TOLD - 1);
    await made.alarm();
    expect(posts).toEqual([]);
    vi.setSystemTime(TOLD);
    await made.alarm();
    expect(posts.map((post) => JSON.parse(post.body))).toEqual([
      {
        id: expect.any(Number),
        type: "period.closed",
        created_at: iso(TOLD),
        data: { board: "day", title: "Day", period: "2030-06-10", of: 12, top: expect.any(Array) },
      },
    ]);
    const { top } = JSON.parse(posts[0]!.body).data;
    expect([top.length, top[0]]).toEqual([10, { place: 1, player: "u12", handle: expect.any(String), score: 12, tiebreak: 0 }]);
    // The server must know who is not on public lists before it shows the winners.
    expect(top[1]).toEqual({ place: 2, player: "u11", handle: expect.any(String), score: 11, tiebreak: 0, hidden: "public" });
    expect(await timers(made)).toEqual([]);
    await made.alarm();
    expect(posts.length).toBe(1);
  });

  it("waits 5 minutes for a result that was on its way, and does not tell twice when one comes later", async () => {
    const made = await newApp("timer-late");
    await made.send("POST", "/boards", { boards: [{ ...BOARD, closes_after: 0 }] });
    await made.hook();
    const midnight = Date.parse("2030-06-11T00:00:00Z");
    const late = (player: string, score: number) => made.event(player, { occurred_at: iso(midnight - 10_000), scores: [{ board: "day", score }] });
    // The only results of the day, and both come after its end.
    vi.setSystemTime(midnight + 60_000);
    await late("u1", 5);
    await late("u2", 9);
    vi.setSystemTime(midnight + 5 * 60_000);
    await made.alarm();
    const told = () => posts.map((post) => JSON.parse(post.body).data).map(({ of, top }) => [of, ...top.map(({ player }: { player: string }) => player)]);
    expect(told()).toEqual([[2, "u2", "u1"]]);
    // Hours later it still counts on the board.
    vi.setSystemTime(midnight + 2 * HOUR);
    expect((await late("u3", 12)).body.scores).toMatchObject([{ result: "counted" }]);
    await made.alarm();
    expect([told().length, await timers(made)]).toEqual([1, []]);
  });
});

describe("the address of a webhook", () => {
  const REFUSED = [
    "http://game.example/h",
    "ftp://game.example/h",
    "game.example/h",
    "",
    "https://user@game.example/h",
    "https://user:word@game.example/h",
    "https://game.example:8443/h",
    "https://game.example:80/h",
    "https://127.0.0.1/h",
    "https://127.1/h",
    "https://10.0.0.5/h",
    "https://169.254.169.254/latest",
    "https://2130706433/h",
    "https://0177.0.0.1/h",
    "https://0x7f.0.0.1/h",
    "https://0x7f000001/h",
    "https://%31%32%37.0.0.1/h",
    "https://１２７.0.0.1/h",
    "https://127.0.0.1./h",
    "https://[::1]/h",
    "https://[fd00::1]/h",
    "https://[::ffff:10.0.0.1]/h",
    "https://localhost/h",
    "https://LocalHost./h",
    "https://app.localhost/h",
    "https://intranet/h",
    "https://printer.local/h",
    "https://db.internal/h",
    "https://game.example./h",
    "https://scoreroost.test/h",
    "https://SCOREROOST.test:443/h",
    "https://api.scoreroost.test/h",
    "https://mcp.scoreroost.test/h",
  ];

  it("is https, a domain name and the usual port, and never one of ours", async () => {
    for (const address of REFUSED) expect([address, allowed(env, address)]).toEqual([address, false]);
    for (const address of ["https://game.example/h", "https://game.example:443/h", "https://hooks.game.example/a?b=1", "https://notscoreroost.test/h"]) expect([address, allowed(env, address)]).toEqual([address, true]);
    const made = await newApp("addresses");
    for (const url of ["https://127.0.0.1/h", "https://scoreroost.test/h", "http://game.example/h"]) expect((await made.hook(url)).body.error).toBe("bad_webhook_url");
    expect((await made.send("GET", "/webhooks")).body.webhooks).toEqual([]);
  });

  it("is a server on the same computer, only for a copy that runs there", () => {
    const [local, own] = [{ ...env, AUTH_ORIGIN: "http://127.0.0.1:5173" }, { ...env, AUTH_ORIGIN: "http://localhost:5173" }];
    for (const at of [local, own]) {
      for (const address of ["http://localhost:8787/h", "http://127.0.0.1:8787/h"]) expect([address, allowed(at, address), allowed(env, address)]).toEqual([address, true, false]);
      for (const address of ["http://localhost:5173/h", "http://me@localhost:8787/h", "https://localhost:8787/h", "http://192.168.0.7:8787/h", "http://[::1]:8787/h", "http://game.example/h"]) expect([address, allowed(at, address)]).toEqual([address, false]);
      expect(allowed(at, "https://game.example/h")).toBe(true);
    }
  });

  it("is checked again before each send", async () => {
    const made = await newApp("addresses-later");
    await made.hook();
    await message(made);
    // As if the rules had become stricter since it was saved.
    await made.inside(({ store }) => void store.all("UPDATE endpoint SET url = 'https://127.0.0.1/h'"));
    await made.alarm();
    expect(posts).toEqual([]);
    expect(await outbox(made)).toMatchObject([{ state: "waiting", tries: 1, status: null }]);
  });
});

describe("a message", () => {
  it("is signed, follows no redirect, and comes again after one", async () => {
    const made = await newApp("signed");
    const { body: hook } = await made.hook();
    await message(made);
    answer = () => 302;
    await made.alarm();
    const [line] = await outbox(made);
    expect(line).toMatchObject({ state: "waiting", tries: 1, status: 302, due: AT + MINUTE });
    const [post] = posts;
    expect(post).toMatchObject({ url: "https://game.example/hook", method: "POST", redirect: "manual", signal: expect.any(AbortSignal) });
    expect(JSON.parse(post!.body)).toEqual({ id: line!.number, type: "level.up", created_at: iso(AT), data: { currency: "xp", title: "XP", player: "u1", level: 2 } });
    const signed = createHmac("sha256", hook.secret).update(`${AT / 1000}.${post!.body}`).digest("hex");
    expect(post!.headers["ScoreRoost-Signature"]).toBe(`t=${AT / 1000},v1=${signed}`);
    expect(await made.alarmAt()).toBe(AT + MINUTE);

    answer = () => 200;
    vi.setSystemTime(AT + MINUTE);
    await made.alarm();
    expect(await outbox(made)).toMatchObject([{ state: "sent", tries: 2, status: 200, due: null }]);
    expect(JSON.parse(posts[1]!.body).id).toBe(line!.number);
  });

  it.each([
    ["an app that was stopped", "UPDATE app SET status = 'suspended' WHERE workspace = ?"],
    ["a studio that we froze", "UPDATE workspace SET frozen = 1 WHERE id = ?"],
  ])("is not sent for %s", async (what, stop) => {
    const made = await newApp(`sender of ${what}`);
    await made.hook();
    await message(made);
    await env.DB.prepare(stop).bind(made.app.workspace).run();
    await made.alarm();
    expect(posts).toEqual([]);
    expect(await outbox(made)).toMatchObject([{ state: "waiting", tries: 0, status: null }]);
    expect(await made.alarmAt()).toBe(AT + HOUR);
    // Four days of it are no failure of the webhook, and then all arrives.
    for (let hour = 1; hour <= 96; hour++) {
      vi.setSystemTime(AT + hour * HOUR);
      if (hour % 24 === 0) await message(made);
      await made.alarm();
    }
    expect(posts).toEqual([]);
    expect(await made.inside(({ store }) => store.all("SELECT failing, off FROM endpoint"))).toEqual([{ failing: null, off: null }]);
    await env.DB.batch([env.DB.prepare("UPDATE app SET status = 'live' WHERE workspace = ?").bind(made.app.workspace), env.DB.prepare("UPDATE workspace SET frozen = NULL WHERE id = ?").bind(made.app.workspace)]);
    vi.setSystemTime(AT + 97 * HOUR);
    await made.alarm();
    expect(posts).toHaveLength(5);
  });

  it("is still signed with the secret that the server has after two new ones in a day, also after a restore", async () => {
    const made = await newApp("rotated twice");
    const { body: hook } = await made.hook();
    const fresh = async () => (await made.send("POST", `/webhooks/${hook.id}/new-secret`)).body.secret as string;
    const signed = (secret: string, post: Post) => `v1=${createHmac("sha256", secret).update(`${Math.floor(Date.now() / 1000)}.${post.body}`).digest("hex")}`;
    const arrives = async () => {
      await message(made);
      await made.alarm();
      const post = posts.at(-1)!;
      return { post, by: post.headers["ScoreRoost-Signature"]!.split(",").slice(1) };
    };
    const second = await fresh();
    vi.setSystemTime(AT + HOUR);
    const third = await fresh();
    let { post, by } = await arrives();
    expect(by).toEqual([third, second, hook.secret].map((secret) => signed(secret, post)));

    const lines = await made.inside(async (object) => (await object.exportPart(null)).lines.filter((line) => line.startsWith('{"webhook"')));
    await made.inside(({ store }) => (removeEndpoint(store, hook.id), restorePart(store, lines, store.now())));
    vi.setSystemTime(AT + 2 * HOUR);
    ({ post, by } = await arrives());
    expect(by).toEqual([third, second, hook.secret].map((secret) => signed(secret, post)));

    // A day after the last change only the last one is left, and the next change starts from it.
    vi.setSystemTime(AT + HOUR + DAY);
    ({ post, by } = await arrives());
    expect(by).toEqual([signed(third, post)]);
    const fourth = await fresh();
    vi.setSystemTime(AT + 2 * HOUR + DAY);
    ({ post, by } = await arrives());
    expect(by).toEqual([fourth, third].map((secret) => signed(secret, post)));
  });

  it("has the old secret too for a day after a new one, and no export or table holds a secret", async () => {
    const made = await newApp("rotated");
    const { body: hook } = await made.hook();
    const { body: fresh } = await made.send("POST", `/webhooks/${hook.id}/new-secret`);
    expect(fresh.secret).not.toBe(hook.secret);
    expect(fresh.old_secret_until).toBe(iso(AT + DAY));
    const signed = (secret: string, post: Post) => createHmac("sha256", secret).update(`${Math.floor(Date.now() / 1000)}.${post.body}`).digest("hex");
    await message(made);
    await made.alarm();
    expect(posts[0]!.headers["ScoreRoost-Signature"]!.split(",").slice(1)).toEqual([`v1=${signed(fresh.secret, posts[0]!)}`, `v1=${signed(hook.secret, posts[0]!)}`]);
    vi.setSystemTime(AT + DAY);
    await message(made);
    await made.alarm();
    expect(posts[1]!.headers["ScoreRoost-Signature"]!.split(",").slice(1)).toEqual([`v1=${signed(fresh.secret, posts[1]!)}`]);

    const kept = await made.inside(async (object, storage) => JSON.stringify([storage.sql.exec("SELECT * FROM endpoint").toArray(), (await object.exportPart(null)).lines]));
    expect(kept).toContain('\\"webhook\\"');
    expect(kept).not.toContain("sr_wh_");
  });

  it("is tried after 1, 5 and 30 minutes and 2, 6 and 24 hours, and then it failed", async () => {
    const made = await newApp("tries");
    await made.hook();
    await message(made);
    answer = () => 500;
    let now = AT;
    for (const [tries, minutes] of [1, 5, 30, 120, 360, 1440].entries()) {
      await made.alarm();
      expect(await outbox(made)).toMatchObject([{ state: "waiting", tries: tries + 1, due: now + minutes * MINUTE }]);
      now += minutes * MINUTE;
      vi.setSystemTime(now);
    }
    await made.alarm();
    expect(await outbox(made)).toMatchObject([{ state: "failed", tries: 7, due: null, ends: now + 30 * DAY }]);
    expect(posts.length).toBe(7);
  });

  it("goes a day after it arrived when it warned of a streak, and after 7 days else", async () => {
    const made = await newApp("sent-ends");
    await made.hook();
    await message(made);
    await made.inside(({ store }) => store.change(store.now(), () => queue(store, "streak.at_risk", { streak: "days", players: ["u1"] }, store.now())));
    await made.alarm();
    expect((await outbox(made)).map(({ kind, state, ends }) => [kind, state, ends])).toEqual([["level.up", "sent", AT + 7 * DAY], ["streak.at_risk", "sent", AT + DAY]]);
  });

  it("starts again whole when the developer sends it again while a try is under way", async () => {
    const made = await newApp("again-under-way");
    await made.hook();
    await message(made);
    answer = () => 500;
    await made.alarm();
    const { number } = (await outbox(made))[0]!;
    vi.setSystemTime(AT + MINUTE);
    vi.mocked(fetch).mockImplementationOnce(async () => {
      expect((await made.send("POST", "/webhooks/send-again", { number })).body).toEqual({ queued: true });
      return new Response(null, { status: 500 });
    });
    await made.alarm();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await outbox(made)).toMatchObject([{ state: "waiting", tries: 0, status: null, due: AT + MINUTE }]);
  });

  it("turns the webhook off after 3 days without one success, tells the owners once, and can be sent again", async () => {
    const made = await newApp("gone-server");
    await env.DB.prepare("UPDATE user SET email = 'owner-gs@scoreroost.test' WHERE id = 'owner of gone-server'").run();
    const mails: { to: string; text: string }[] = [];
    Object.assign(env, { EMAIL: { send: async (mail: { to: string; text: string }) => void mails.push(mail) } });
    const { body: hook } = await made.hook("https://game.example/hook/private-path");
    answer = () => 500;
    await message(made);
    await made.alarm();
    vi.setSystemTime(AT + 3 * DAY - 1);
    await made.alarm();
    expect((await made.send("GET", "/webhooks")).body.webhooks[0]).toMatchObject({ off: false, failing_since: iso(AT) });

    vi.setSystemTime(AT + 3 * DAY + MINUTE); // It rests for a minute after each failure.
    await message(made);
    await made.alarm();
    const after = (await made.send("GET", "/webhooks")).body;
    expect(after.webhooks[0]).toMatchObject({ off: true });
    expect(after.messages.map(({ state, next_try_at }: { state: string; next_try_at: string | null }) => [state, next_try_at])).toEqual([["failed", null], ["failed", null]]);
    expect(mails).toEqual([expect.objectContaining({ to: "owner-gs@scoreroost.test" })]);
    expect(mails[0]!.text).toContain("game.example");
    expect(mails[0]!.text).not.toContain("private-path");

    // Nothing more goes to it, and nothing new waits for it.
    const count = posts.length;
    await message(made);
    await made.alarm();
    expect([posts.length, (await outbox(made)).length, mails.length]).toEqual([count, 2, 1]);
    const number = after.messages[0].number;
    expect((await made.send("POST", "/webhooks/send-again", { number })).body.error).toBe("webhook_off");

    answer = () => 204;
    expect((await made.send("POST", "/webhooks", { id: hook.id, url: hook.url, events: hook.events })).body).toMatchObject({ off: false, failing_since: null });
    expect((await made.send("POST", "/webhooks/send-again", { number })).body).toEqual({ queued: true });
    await made.alarm();
    expect(JSON.parse(posts.at(-1)!.body).id).toBe(number);
    expect((await outbox(made)).map(({ state }) => state)).toEqual(["failed", "sent"]);
  });

  it("tells the owners of the second webhook that goes off when D1 failed at the first, and reports the first", async () => {
    const made = await newApp("two gone");
    await env.DB.prepare("UPDATE user SET email = 'owner-two@scoreroost.test' WHERE id = 'owner of two gone'").run();
    const mails: { to: string; text: string }[] = []; // The desk gets one too.
    Object.assign(env, { EMAIL: { send: async (mail: { to: string; text: string }) => void mails.push(mail) } });
    for (const host of ["one", "two"]) await made.hook(`https://${host}.example/hook`);
    answer = () => 500;
    await message(made);
    await made.alarm();
    vi.setSystemTime(AT + 3 * DAY + MINUTE);
    const real = env.DB.prepare.bind(env.DB);
    let asked = 0;
    vi.spyOn(env.DB, "prepare").mockImplementation((query) => {
      if (query.startsWith("SELECT app.name, u.email") && !asked++) throw new Error("D1 is away");
      return real(query);
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await made.alarm();
    expect(await made.inside(({ store }) => store.all("SELECT 1 FROM endpoint WHERE off IS NULL"))).toEqual([]);
    expect(asked).toBe(2);
    expect(mails.filter(({ to }) => to === "owner-two@scoreroost.test").map(({ text }) => text)).toEqual([expect.stringMatching(/ to (one|two)\.example /)]); // The webhooks have no order.
    expect(log.mock.calls.flat().join()).toContain("webhook_off_not_told");
  });

  it("does not let a webhook rest where one message arrived and a later one failed at the same time", async () => {
    const made = await newApp("half well");
    await made.hook();
    for (const player of ["u1", "u2"]) await message(made, player);
    answer = () => (posts.length === 1 ? 204 : 500);
    await made.alarm();
    expect((await outbox(made)).map(({ state }) => state).sort()).toEqual(["sent", "waiting"]);
    expect(await made.inside(({ store }) => store.all("SELECT failing, rest_until FROM endpoint"))).toEqual([{ failing: null, rest_until: null }]);
  });

  it("sends a test to one webhook only, signed and without a player, and a copy of it loads", async () => {
    const made = await newApp("tested");
    const { body: hook } = await made.hook();
    await made.hook("https://other.example/hook");
    const before = (await made.inside(({ store }) => store.told(store.now()))).events;
    const said = await made.send("POST", `/webhooks/${hook.id}/test`);
    expect(said.body).toEqual({ queued: true, number: expect.any(Number) });
    await made.alarm();
    expect(posts.map(({ url }) => url)).toEqual(["https://game.example/hook"]);
    expect(JSON.parse(posts[0]!.body)).toEqual({ id: said.body.number, type: "test", created_at: iso(AT), data: { message: expect.any(String) } });
    const signature = createHmac("sha256", hook.secret).update(`${AT / 1000}.${posts[0]!.body}`).digest("hex");
    expect(posts[0]!.headers["ScoreRoost-Signature"]).toBe(`t=${AT / 1000},v1=${signature}`);
    expect((await made.send("GET", "/webhooks")).body.messages).toMatchObject([{ number: said.body.number, webhook: hook.id, type: "test", state: "sent", status: 204 }]);
    expect((await made.inside(({ store }) => store.told(store.now()))).events).toBe(before + 1);

    // Nothing subscribes to it, and one that is off gets none.
    expect((await made.hook("https://game.example/third", ["test"])).body.error).toBe("bad_request");
    await made.send("POST", "/webhooks", { id: hook.id, url: hook.url, events: hook.events, off: true });
    expect((await made.send("POST", `/webhooks/${hook.id}/test`)).body.error).toBe("webhook_off");
    expect((await made.send("POST", `/webhooks/${"A".repeat(16)}/test`)).body.error).toBe("no_webhook");

    const lines: string[] = [];
    for (let next: string | null = null, first = true; first || next; first = false) {
      const part: { lines: string[]; next: string | null } = await made.object().exportPart(next);
      lines.push(...part.lines);
      next = part.next;
    }
    const copy = await newApp("tested-copy");
    await copy.object().restorePart(lines);
    expect((await outbox(copy)).map(({ kind }) => kind)).toEqual(["test"]);
  });

  it("is not written down for a webhook that was removed while we waited for its answer", async () => {
    const made = await newApp("removed-meanwhile");
    const { body: hook } = await made.hook();
    await message(made);
    await made.inside(async (object) => {
      answer = () => {
        object.store.change(Date.now(), () => removeEndpoint(object.store, hook.id));
        return 500;
      };
      await object.alarm();
    });
    expect(posts.length).toBe(1);
    expect(await outbox(made)).toEqual([]);
    expect((await made.send("GET", "/webhooks")).body).toEqual({ webhooks: [], messages: [] });
  });
});

describe("a row of messages", () => {
  /** `n` messages that are due, as one minute after another made them. */
  const many = (made: Made, n: number, endpoint: string, first = 1) =>
    made.inside(({ store }) =>
      void store.change(store.now(), () =>
        store.all(
          `WITH RECURSIVE n(i) AS (SELECT ?1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1 + ?2 - 1)
           INSERT INTO outbox (number, endpoint, kind, body, state, due, ends) SELECT i, ?3, 'level.up', json_object('type', 'level.up', 'data', json_object('player', 'p' || CAST(i AS INTEGER))), 'waiting', ?4 - 1000000 + i, ?4 + 1e9 FROM n`,
          first,
          n,
          endpoint,
          Date.now(),
        ),
      ),
    );
  const waits = async (made: Made, endpoint: string) => (await outbox(made)).filter((line) => line.endpoint === endpoint && line.state === "waiting");

  it("of a webhook that never answers holds up no other, and one try a minute goes there", async () => {
    const made = await newApp("dead-and-well");
    const { body: dead } = await made.hook("https://dead.example/hook", ["period.closed"]);
    const { body: well } = await made.hook("https://game.example/hook", ["level.up"]);
    await many(made, 200, dead.id);
    await message(made);
    vi.mocked(fetch).mockImplementation(async (input) => {
      posts.push({ url: String(input) } as Post);
      if (String(input).includes("dead")) throw new Error("No answer.");
      return new Response(null, { status: 204 });
    });
    await made.alarm();
    expect(await waits(made, well.id)).toEqual([]);
    // Its share of the 6 calls at once found out, and the others were not tried.
    expect((await waits(made, dead.id)).filter(({ tries }) => tries)).toHaveLength(3);
    expect(await made.alarmAt()).toBe(AT + MINUTE);

    // A new message goes at once, although the other webhook rests.
    vi.setSystemTime(AT + 10_000);
    await message(made);
    posts = [];
    await made.alarm();
    expect(posts.map(({ url }) => url)).toEqual(["https://game.example/hook"]);
    vi.setSystemTime(AT + MINUTE);
    posts = [];
    await made.alarm();
    expect(posts.map(({ url }) => url)).toEqual(["https://dead.example/hook"]);
    expect(await made.alarmAt()).toBe(AT + 2 * MINUTE);

    // Somebody asks to try it now.
    await made.send("POST", `/webhooks/${dead.id}/test`);
    expect(await made.inside(({ store }) => nextTry(store))).toBeLessThanOrEqual(Date.now());
    // Once one arrives, the row moves again.
    vi.mocked(fetch).mockImplementation(async () => new Response(null, { status: 204 }));
    for (let i = 0; i < 12; i++) {
      await made.alarm();
      vi.setSystemTime(Date.now() + 1000);
    }
    expect((await waits(made, dead.id)).every(({ tries }) => tries)).toBe(true);
  });

  it("goes out a second apart as long as it moves, with 6 calls at once at most", async () => {
    const made = await newApp("long-row");
    const { body: hook } = await made.hook();
    await many(made, 200, hook.id);
    await made.inside(({ store }) => void store.all("UPDATE meta SET wakes = 5000"));
    let [open, most] = [0, 0];
    vi.mocked(fetch).mockImplementation(async () => {
      most = Math.max(most, ++open);
      await new Promise((done) => setTimeout(done, 1));
      open--;
      return new Response(null, { status: 204 });
    });
    for (let wake = 1; wake <= 4; wake++) {
      await made.alarm();
      expect(await waits(made, hook.id)).toHaveLength(200 - wake * 45); // Of the 50 calls to the outside that a wake has on the free plan.
      expect(await made.alarmAt()).toBe(Date.now() + 1000);
      vi.setSystemTime(Date.now() + 1000);
    }
    expect(most).toBe(6);
    // No call starts long after the first: what is left stays untried.
    vi.mocked(fetch).mockImplementation(async () => (vi.setSystemTime(Date.now() + 5000), new Response(null, { status: 204 })));
    await made.alarm();
    const left = await waits(made, hook.id);
    expect(left.length).toBeGreaterThan(0);
    expect(left.every(({ tries }) => tries === 0)).toBe(true);
  });

  /** Says that the copy has the paid plan, for one test. */
  const paid = async (run: () => Promise<void>) => {
    await env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES ('limits', '{\"plan\":\"paid\"}') ON CONFLICT DO UPDATE SET value = excluded.value").run();
    try {
      await run();
    } finally {
      await env.DB.prepare("DELETE FROM ops_setting WHERE name = 'limits'").run();
    }
  };
  const row = async (name: string, n = 200) => {
    const made = await newApp(name);
    const { body: hook } = await made.hook();
    await many(made, n, hook.id);
    return { made, left: async () => (await waits(made, hook.id)).length };
  };

  it("goes out in one wake with the paid plan, for 20 seconds at most", () =>
    paid(async () => {
      const { made, left } = await row("paid-row");
      await made.alarm();
      expect([posts.length, new Set(posts.map(({ body }) => JSON.parse(body).id)).size, await left()]).toEqual([200, 200, 0]);

      const slow = await row("paid-slow", 400);
      posts = [];
      answer = () => (posts.length % 48 ? 204 : (vi.setSystemTime(Date.now() + 4500), 204)); // 4.5 seconds for each round.
      await slow.made.alarm();
      expect(posts).toHaveLength(5 * 48);
      expect(await slow.left()).toBe(400 - 5 * 48);
      expect(await slow.made.alarmAt()).toBe(Date.now() + 1000);
    }));

  it("stops after the round in which the app is wiped, closed, away, full or on the free plan, or its server fails", () =>
    paid(async () => {
      /** What happens while the first round is on its way, and how many messages still wait after the wake. */
      const during = async (name: string, change: (object: AppObject, made: Made) => unknown) => {
        const { made, left } = await row(name);
        posts = [];
        await made.inside(async (object) => {
          vi.mocked(fetch).mockImplementation(async (input, init) => {
            posts.push({ url: String(input), ...(init as Omit<Post, "url">) });
            if (posts.length === 1) await change(object, made);
            return new Response(null, { status: answer() });
          });
          await object.alarm();
        });
        return [posts.length, await left()];
      };
      const app = (set: string) => (_: AppObject, made: Made) => env.DB.prepare(`UPDATE app SET ${set} WHERE id = ?`).bind(made.app.id).run();
      expect(await during("paid-closed", app("status = 'suspended'"))).toEqual([48, 152]);
      expect(await during("paid-away", app(`rewound_json = '{"run":"r","at":0}'`))).toEqual([48, 152]);
      expect(await during("paid-full", app(`limits_json = '{"rows_written":{"n":1,"per":"day"}}'`))).toEqual([48, 152]);
      expect(await during("paid-no-more", () => env.DB.prepare(`UPDATE ops_setting SET value = '{"plan":"free"}' WHERE name = 'limits'`).run())).toEqual([48, 152]);
      await env.DB.prepare(`UPDATE ops_setting SET value = '{"plan":"paid"}' WHERE name = 'limits'`).run();
      const [sent] = await during("paid-wiped", (object) => object.wipe());
      expect(sent).toBeLessThanOrEqual(48);
      answer = () => 500;
      expect(await during("paid-failing", () => {})).toEqual([6, 200]);
    }));

  it("does not rest for one message that the server refuses while others arrive", async () => {
    const made = await newApp("one-refused");
    const { body: hook } = await made.hook();
    await many(made, 60, hook.id);
    vi.mocked(fetch).mockImplementation(async (_, init) => new Response(null, { status: String(init!.body).includes('"p3"') ? 500 : 204 }));
    await made.alarm();
    expect(await made.alarmAt()).toBe(AT + 1000);
    expect((await made.send("GET", "/webhooks")).body.webhooks[0]).toMatchObject({ failing_since: null });
    vi.setSystemTime(AT + 1000);
    await made.alarm();
    expect(await waits(made, hook.id)).toMatchObject([{ number: 3, tries: 1 }]);
  });

  it("is not read by an event or by the news of another webhook, however long it is", async () => {
    const made = await newApp("long-dead-row");
    const { body: dead } = await made.hook("https://dead.example/hook", ["period.closed"]);
    await made.hook("https://game.example/hook", ["level.up"]);
    await many(made, 5000, dead.id);
    await message(made);
    await made.inside(({ store }) => {
      store.all("UPDATE endpoint SET failing = ?, rest_until = ? WHERE id = ?", AT, AT + MINUTE, dead.id);
      const before = store.rowsRead;
      expect(dueLines(store, AT)).toHaveLength(1);
      expect(nextTry(store)).toBe(AT);
      expect(store.rowsRead - before).toBeLessThan(20);
    });
  });
});

describe("the time that webhooks wait", () => {
  it("counts as time of the app, and with none left a message keeps its place until midnight", async () => {
    const made = await newApp("waits");
    await made.hook();
    await message(made);
    const used = () => made.inside(({ store }) => store.all<{ busy_ms: number }>("SELECT busy_ms FROM usage_day ORDER BY day DESC LIMIT 1")[0]!.busy_ms);
    answer = () => (vi.setSystemTime(Date.now() + 9000), 204); // A slow server.
    await made.alarm();
    expect(posts).toHaveLength(1);
    await message(made, "u2"); // The time lands with a change.
    expect(await used()).toBeGreaterThanOrEqual(9000);

    // 0.128 GB for 9 seconds is more than 1.
    await env.DB.prepare("UPDATE app SET limits_json = ? WHERE id = ?").bind(JSON.stringify({ busy: { n: 1, per: "day" } }), made.app.id).run();
    await made.inside(({ store }) => copyUsage(env.DB, made.app.id, store));
    await judge(env.DB);
    vi.setSystemTime(Date.now() + MINUTE);
    await made.alarm();
    expect(posts).toHaveLength(1);
    expect((await outbox(made)).filter(({ state }) => state !== "sent")).toMatchObject([{ tries: 0 }]);
    const midnight = Date.parse("2030-06-11T00:00:00Z");
    expect(await made.alarmAt()).toBeGreaterThanOrEqual(midnight);
    expect(await made.alarmAt()).toBeLessThan(midnight + HOUR);

    vi.setSystemTime(midnight + MINUTE);
    await made.alarm();
    expect(posts).toHaveLength(2);
  });
});

describe("the alarm", () => {
  it("lets an app with nothing to do sleep", async () => {
    const made = await newApp("asleep");
    await made.hook();
    expect(await made.alarm()).toBe(true);
    expect(await made.alarmAt()).toBe(null);
  });

  it("copies the usage at the first and the last wake of a long clean-up, and not at those between", async () => {
    const made = await newApp("long-clean-up");
    await made.event("u1", { actions: [{ name: "go" }] });
    const copies = await made.inside(async (object) => {
      const { store } = object;
      store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 22000) INSERT INTO event_key (player, key, received) SELECT (SELECT number FROM player), 'old' || i, 0 FROM n");
      vi.spyOn(store, "passed").mockReturnValue(false); // Or the many rows are told to D1 by themselves.
      const prepare = vi.spyOn(env.DB, "prepare");
      const said: number[] = [];
      for (let left = 1; left; [{ left }] = store.all<{ left: number }>("SELECT count(*) AS left FROM event_key WHERE received = 0") as [{ left: number }]) {
        prepare.mockClear();
        await object.alarm();
        said.push(prepare.mock.calls.filter(([query]) => query.includes("INSERT INTO usage_day")).length);
        vi.setSystemTime(Date.now() + 1000);
      }
      return said;
    });
    // The files share one D1, and so many rows would fill the day of the whole copy.
    await env.DB.prepare("DELETE FROM usage_day WHERE app = ?").bind(made.app.id).run();
    await judge(env.DB);
    expect(copies.length).toBeGreaterThan(3);
    expect(copies).toEqual([1, ...copies.slice(2).map(() => 0), 1]);
  });

  it("does the other parts when one fails, and comes again", async () => {
    const made = await newApp("one-fails");
    await made.send("POST", "/boards", { boards: [BOARD] });
    await made.hook();
    await made.event("u1");
    // A board that cannot be read makes the timers fail, and D1 is away for the copy of the usage.
    await made.inside(({ store }) => void store.all("UPDATE board SET settings_json = 'broken'"));
    await message(made);
    vi.setSystemTime(TOLD);
    const prepare = env.DB.prepare.bind(env.DB);
    vi.spyOn(env.DB, "prepare").mockImplementation((query) => {
      if (query.includes("usage_day")) throw new Error("D1 is away");
      return prepare(query);
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await made.alarm()).toBe(true);
    expect(posts.length).toBe(1);
    // Not at once, although the timer is still due.
    expect(await made.alarmAt()).toBe(TOLD + HOUR);
    expect((await timers(made)).length).toBe(1);
    // The files share one D1, and the nightly copy of a later test reads every app.
    await made.inside(({ store }) => void store.all("UPDATE board SET settings_json = ?", JSON.stringify({ ...BOARD, key: undefined, title: undefined })));
    await made.object().wipe();
  });
});

describe("the parts of a test app", () => {
  it("come without the A/B tests of the app, and a reset ends its own and puts the counts back", async () => {
    const live = await newApp("reset-parts");
    const plan = (store: AppObject["store"]) => {
      store.all("INSERT INTO extra (kind, key, title, settings_json) VALUES ('experiment', 'speed', 'Speed', '{}')");
      store.all("INSERT INTO experiment (id, key, title, starts, until, settings_json) VALUES (1, 'speed', 'Speed', ?, ?, '{}')", "2030-06-10", "2030-06-24");
      store.extras = true;
      store.rules = undefined;
    };
    await live.inside(({ store }) => plan(store));
    expect(await live.object().setup()).toMatchObject({ experiments: [{ key: "speed", days: 14 }] });
    const test = await withKey((await createTestApp(env, actor("reset-parts"), live.app)) as App);
    expect(await test.inside(({ store }) => rulesOf(store).experiments)).toEqual([]);
    await test.inside(({ store }) => {
      plan(store);
      store.all("INSERT INTO code_batch (id, key, title, gives_json, \"from\", ends, used) VALUES (1, 'b', 'B', '[]', 'server', ?, 3)", AT + DAY);
      store.all("INSERT INTO news (id, state, texts_json, starts, ends, created, sent, failed, opened, taken) VALUES (1, 'ended', '{}', 0, ?, 0, 5, 1, 2, 1)", AT + DAY);
    });
    expect(await test.object().resetClock(room(1e9))).toMatchObject({ ahead_minutes: 0 });
    expect(await test.inside(({ store }) => [store.all("SELECT 1 FROM extra"), store.all("SELECT used FROM code_batch"), store.all("SELECT sent, failed, opened, taken FROM news")])).toEqual([[], [{ used: 0 }], [{ sent: 0, failed: 0, opened: 0, taken: 0 }]]);
  });
});

describe("a part of the app whose work fails", () => {
  afterEach(() => void Object.assign(creationsLife, { due: LIFE.due, work: LIFE.work }));
  const LIFE = { due: creationsLife.due, work: creationsLife.work };

  it("rests for an hour, and the messages that wait go on a second later", async () => {
    const made = await newApp("part-fails");
    await made.hook();
    await made.inside(({ store }) => store.change(store.now(), () => {
      for (let i = 0; i < 200; i++) queue(store, "level.up", { currency: "xp", title: "XP", player: `u${i}`, level: 2 }, store.now());
    }));
    let tries = 0;
    creationsLife.due = () => 0;
    creationsLife.work = () => (tries++, (() => { throw new Error("made up"); })());
    vi.spyOn(console, "error").mockImplementation(() => {});
    await made.alarm();
    const first = posts.length;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(200);
    expect(await made.alarmAt()).toBeLessThanOrEqual(Date.now() + 1000);
    expect(await made.inside(({ store }) => store.all("SELECT stuck_until FROM meta"))).toEqual([{ stuck_until: 0 }]);
    for (let i = 0; i < 9 && posts.length < 200; i++) {
      vi.setSystemTime(Date.now() + 1000);
      await made.alarm();
    }
    expect([posts.length, tries]).toEqual([200, 1]);
    expect(await made.alarmAt()).toBe(AT + HOUR);
    vi.setSystemTime(AT + HOUR);
    await made.alarm();
    expect(tries).toBe(2);
  });
});

describe("a wake with more timers than one run takes", () => {
  /** An app with 1,500 players whose streak ends tonight, at the moment when all of them are warned. */
  async function crowd(workspace: string) {
    const made = await newApp(workspace);
    expect((await made.send("POST", "/setup", { streaks: SETUP.streaks })).body.saved).toBe(true);
    await made.hook();
    expect((await made.event("u1", { actions: GO.actions })).status).toBe(200);
    await made.inside(({ store }) =>
      void store.change(store.now(), () => {
        const numbers = "WITH RECURSIVE n(i) AS (SELECT 1000 UNION ALL SELECT i + 1 FROM n WHERE i < 2498)";
        store.all(`${numbers} INSERT INTO player (number, external_id, handle, created, last_day) SELECT i, 'p' || CAST(i AS INTEGER), 'h' || CAST(i AS INTEGER), created, last_day FROM n, player WHERE external_id = 'u1'`);
        store.all("INSERT INTO streak (player, rule, base_json, days_json) SELECT number, rule, base_json, days_json FROM player, streak WHERE number >= 1000");
        store.all("INSERT INTO timer (kind, ref, due, day) SELECT kind, substr(ref, 1, instr(ref, ':')) || number, due, day FROM player, timer WHERE number >= 1000 AND kind = 'streak'");
      }),
    );
    expect((await timers(made)).map(({ due }) => due)).toEqual(Array(1500).fill(WARNED));
    vi.setSystemTime(WARNED);
    return made;
  }
  const left = async (made: Made) => (await timers(made)).filter(({ due }) => due <= WARNED).length;

  it("runs them all before the first slow answer of a server", async () => {
    const made = await crowd("crowd-slow");
    let open = () => {};
    const gate = new Promise<void>((done) => (open = done));
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      posts.push({ url: String(input), ...(init as Omit<Post, "url">) });
      await gate;
      return new Response(null, { status: 204 });
    });
    const wake = made.alarm();
    await vi.waitFor(() => expect(posts.length).toBeGreaterThan(0));
    const waiting = await left(made);
    open();
    await wake;
    expect(waiting).toBe(0);
    const warned = (await outbox(made)).filter(({ kind }) => kind === "streak.at_risk").flatMap(({ body }) => JSON.parse(body).data.players);
    expect([warned.length, new Set(warned).size]).toEqual([1500, 1500]);
  });

  it("stops when the app is emptied between two rounds", async () => {
    const made = await crowd("crowd-wiped");
    await made.inside(async (object) => {
      vi.spyOn(scheduler, "wait").mockImplementationOnce(async () => {
        await object.wipe();
        object.store.change(object.store.now(), () => object.store.all("INSERT INTO timer (kind, ref, due) VALUES ('streak', '1:1', 1)"));
      });
      await object.alarm();
    });
    expect([await timers(made), posts]).toEqual([[{ kind: "streak", ref: "1:1", due: 1 }], []]);
  });

  it("does one round at most when the day is full", async () => {
    const made = await crowd("crowd-full");
    await limitRows(made.app.id, 1);
    await made.alarm();
    expect(await left(made)).toBe(1000);
  });
});

/** An app where `u1` and `u2` have something of everything that waits for a time. */
async function full(workspace: string) {
  const made = await newApp(workspace);
  expect((await made.send("POST", "/setup", SETUP)).body.saved).toBe(true);
  await made.hook();
  for (const player of ["u1", "u2"]) expect((await made.event(player, GO)).status).toBe(200);
  return made;
}
const about = (lines: { body: string }[], player: string) => lines.filter(({ body }) => body.includes(`"${player}"`));
const tables = (made: Made) =>
  made.inside(({ store }) => ({
    endpoint: store.all("SELECT id, url, events_json, version, changed, off, created FROM endpoint ORDER BY id"),
    outbox: store.all("SELECT * FROM outbox ORDER BY number"),
    timer: store.all("SELECT kind, due, (SELECT external_id FROM player WHERE number = substr(ref, instr(ref, ':') + 1) AND kind = 'streak') AS player FROM timer ORDER BY kind, player"),
  }));

describe("a player's timers and messages", () => {
  it("are in their copy, without the other players", async () => {
    const made = await full("copy");
    vi.setSystemTime(TOLD);
    await made.alarm();
    const { body } = await made.send("GET", "/players/u1");
    expect(body.warnings).toEqual([{ streak: "days", at: iso(WARNED), day: iso(WARNED).slice(0, 10) }]);
    expect(body.messages.map(({ type }: { type: string }) => type).sort()).toEqual(["goal.done", "level.up", "period.closed"]);
    expect(body.messages.find(({ type }: { type: string }) => type === "period.closed").data.top.map(({ player }: { player: string }) => player)).toEqual(["u1"]);
    expect(JSON.stringify(body)).not.toContain('"u2"');

    // One warning goes out for both of them.
    vi.setSystemTime(WARNED);
    await made.alarm();
    expect(JSON.parse((await outbox(made)).find(({ kind }) => kind === "streak.at_risk")!.body).data.players).toEqual(["u1", "u2"]);
    const { body: later } = await made.send("GET", "/players/u1");
    expect(later.messages.find(({ type }: { type: string }) => type === "streak.at_risk").data.players).toEqual(["u1"]);
    expect(JSON.stringify(later)).not.toContain('"u2"');
  });

  it("go when the player is deleted, and the others stay", async () => {
    const made = await full("erase");
    vi.setSystemTime(WARNED);
    await made.alarm();
    const before = await outbox(made);
    expect(before.some(({ kind }) => kind === "streak.at_risk")).toBe(true);
    // A warning that names both goes whole: it is about the player who goes too.
    expect((await made.send("DELETE", `/players/u1?occurred_at=${iso(WARNED)}`)).body.deleted).toBe(true);
    expect(about(await outbox(made), "u1")).toEqual([]);
    expect(about(await outbox(made), "u2").length).toBeGreaterThan(0);
  });

  it("go for many players with one reading of the messages, and a name that is part of another stays", async () => {
    const made = await newApp("erase-many");
    await made.hook("https://game.example/hook", ["level.up", "streak.at_risk", "period.closed"]);
    const left = await made.inside(({ store }) =>
      store.change(store.now(), () => {
        const now = store.now();
        for (const player of ["ann", "anna", "bob", "cy"]) queue(store, "level.up", { currency: "xp", title: "XP", player, level: 2 }, now);
        queue(store, "streak.at_risk", { streak: "days", title: "Days", players: ["anna", "cy"] }, now);
        queue(store, "period.closed", { board: "day", of: 2, top: [{ place: 1, player: "cy" }, { place: 2, player: "bob" }] }, now);
        const about = () => store.all<{ body: string }>("SELECT body FROM outbox ORDER BY number").map(({ body }) => { const { data } = JSON.parse(body); return data.player ?? data.players ?? data.top.map((line: { player: string }) => line.player); });
        remove(store, [{ number: 1, id: "ann" }]);
        const one = about();
        remove(store, [{ number: 2, id: "bob" }, { number: 3, id: "anna" }]);
        return [one, about()];
      }),
    );
    expect(left).toEqual([["anna", "bob", "cy", ["anna", "cy"], ["cy", "bob"]], ["cy"]]);
  });

  it("go with a streak that has not warned yet", async () => {
    const made = await full("erase-timer");
    expect((await timers(made)).filter(({ kind }) => kind === "streak").length).toBe(2);
    await made.send("DELETE", `/players/u1?occurred_at=${iso(AT)}`);
    expect((await tables(made)).timer.filter((timer) => timer.kind === "streak")).toEqual([{ kind: "streak", due: WARNED, player: "u2" }]);
  });

  it("go when the player is quiet for two years, and the alarm stops", async () => {
    const made = await full("quiet");
    vi.setSystemTime(AT + 800 * DAY);
    for (let i = 0; i < 3; i++) await made.alarm();
    expect(await tables(made)).toMatchObject({ outbox: [], timer: [] });
    expect(await made.inside(({ store }) => store.all("SELECT 1 FROM player"))).toEqual([]);
    expect(await made.alarmAt()).toBe(null);
  });

  it("have an end: 7 days after a message arrived, and 30 after it failed", async () => {
    const made = await newApp("ends");
    await made.send("POST", "/boards", { boards: [BOARD] });
    await made.hook();
    await made.event("u1");
    await message(made);
    await made.alarm();
    answer = () => 500;
    await message(made);
    await made.alarm();
    await made.inside(({ store }) => void store.all("UPDATE outbox SET state = 'failed', due = NULL WHERE state = 'waiting'"));
    const states = async () => (await outbox(made)).filter(({ kind }) => kind === "level.up").map(({ state }) => state);
    expect(await states()).toEqual(["sent", "failed"]);
    answer = () => 204;
    vi.setSystemTime(AT + 7 * DAY);
    await made.alarm();
    expect(await states()).toEqual(["sent", "failed"]);
    vi.setSystemTime(AT + 8 * DAY);
    await made.alarm();
    expect(await states()).toEqual(["failed"]);
    vi.setSystemTime(AT + 31 * DAY);
    await made.alarm();
    expect(await states()).toEqual([]);
  });

  it("come back from an export as they were, also when a piece comes twice", async () => {
    const made = await full("export");
    const lines = await made.inside(async (object) => {
      const all: string[] = [];
      let next: string | null = null;
      do {
        const part: { lines: string[]; next: string | null } = await object.exportPart(next);
        all.push(...part.lines);
        next = part.next;
      } while (next);
      return all;
    });
    for (const kind of ["warning", "webhook", "message"]) expect(lines.some((line) => line.startsWith(`{"${kind}":`))).toBe(true);
    const copy = await newApp("export-copy");
    for (let i = 0; i < 2; i++) await copy.object().restorePart(lines);
    expect(await tables(copy)).toEqual(await tables(made));
  });

  it("do not bring back a player who was deleted, from a message of an export", async () => {
    const made = await full("export-deleted");
    const lines = (await made.object().exportPart("messages0")).lines;
    const copy = await newApp("export-deleted-copy");
    const webhook = (await made.object().exportPart(null)).lines.filter((line) => line.startsWith('{"webhook":'));
    await copy.object().restorePart([...webhook, ...lines]);
    // None of these players is in this app.
    expect(await outbox(copy)).toEqual([]);
  });

  it("keeps the webhooks of today through a restore, not those of the copy", async () => {
    const made = await full("restore");
    const [first] = (await made.send("GET", "/webhooks")).body.webhooks;
    await backUp(env, Date.now());
    await made.send("DELETE", `/webhooks/${first.id}`);
    const { body: second } = await made.hook("https://game.example/new");
    await restoreApp(env, made.app, iso(Date.now()).slice(0, 10));
    const after = (await made.send("GET", "/webhooks")).body;
    expect(after.webhooks.map(({ id }: { id: string }) => id)).toEqual([second.id]);
    expect(after.messages).toEqual([]);
  });
});

describe("another app", () => {
  it("reaches no webhook and no message of this one by its id", async () => {
    const mine = await newApp("tenant-mine");
    const theirs = await newApp("tenant-theirs");
    const { body: hook } = await mine.hook();
    await message(mine);
    const number = (await outbox(mine))[0]!.number;
    const tries = [
      theirs.send("DELETE", `/webhooks/${hook.id}`),
      theirs.send("POST", `/webhooks/${hook.id}/new-secret`),
      theirs.send("POST", "/webhooks/send-again", { number }),
      theirs.send("POST", "/webhooks", { id: hook.id, url: "https://other.example/h", events: ["level.up"] }),
    ];
    for (const said of await Promise.all(tries)) expect([said.status, said.body.error]).toEqual([404, "no_webhook"]);
    expect((await theirs.send("GET", "/webhooks")).body).toEqual({ webhooks: [], messages: [] });
    expect((await mine.send("GET", "/webhooks")).body.webhooks).toEqual([hook]);
  });
});

describe("the clock", () => {
  it("never moves in a live app, whatever the call", async () => {
    const made = await newApp("live-clock");
    await made.send("POST", "/boards", { boards: [BOARD] });
    await made.event("u1");
    expect((await made.send("POST", "/clock", { forward_minutes: 60 })).body.error).toBe("not_a_test_app");
    expect((await made.send("POST", "/clock/reset")).body.error).toBe("not_a_test_app");
    // The object looks for itself, so a route that forgot to look could not move it either.
    expect(await made.object().forward(60, room(1e9))).toEqual({ refused: "not_a_test_app" });
    expect(await made.object().resetClock(room(1e9))).toEqual({ refused: "not_a_test_app" });
    expect(await made.inside(({ store }) => [store.offset, store.all("SELECT clock FROM meta"), store.all("SELECT external_id FROM player")])).toEqual([0, [{ clock: 0 }], [{ external_id: "u1" }]]);
  });

  async function testOf(workspace: string) {
    const live = await newApp(workspace);
    expect((await live.send("POST", "/setup", SETUP)).body.saved).toBe(true);
    const test = await withKey((await createTestApp(env, actor(workspace), live.app)) as App);
    return { live, test };
  }

  it("forgets on a reset from when a refill counts, because nobody has a value from before", async () => {
    const { test } = await testOf("refill-reset");
    const energy = (refill: object | null) => ({ counters: [{ key: "energy", title: "Energy", most: 5, refill }] });
    const from = () => test.inside(({ store }) => rulesOf(store).counters.map(({ refill_from }) => refill_from));
    await test.send("POST", "/setup", energy(null));
    await test.send("POST", "/clock", { forward_minutes: 24 * 60 });
    await test.send("POST", "/setup", energy({ amount: 1, every_seconds: 60 }));
    expect(await from()).toEqual([expect.any(Number)]);
    expect((await test.send("POST", "/clock/reset")).status).toBe(200);
    expect(await from()).toEqual([undefined]);
  });

  it("runs what comes due on the way, in order, each at its own moment", async () => {
    const { test } = await testOf("forward");
    await test.hook();
    await test.event("u1", GO);
    posts = [];
    const used = async () => (await test.object().status(room(100))).today.events;
    const events = await used();
    const said = await test.send("POST", "/clock", { forward_minutes: 3 * 24 * 60 });
    expect(said.body).toEqual({ now: iso(AT + 3 * DAY), ahead_minutes: 3 * 24 * 60 });
    await test.alarm();
    const messages = posts.map((post) => JSON.parse(post.body)).filter(({ type }) => type === "period.closed" || type === "streak.at_risk");
    expect(messages.map(({ type, created_at }) => [type, created_at])).toEqual([
      ["period.closed", iso(TOLD)],
      ["streak.at_risk", iso(WARNED)],
    ]);
    expect(messages[1].data).toMatchObject({ players: ["u1"], ends_at: iso(WARNED + HOUR) });
    // The day of the budget and of the usage is still ours.
    expect(await used()).toBe(events);
    // An event of the moved day counts, and one of the real moment is old by now.
    expect((await test.send("POST", "/events", { player: "u2", occurred_at: iso(AT + 3 * DAY), ...GO }, { "Idempotency-Key": "later" })).status).toBe(200);

    // A deletion cuts its time by the app's clock too, or the player would look newer than it.
    expect((await test.send("DELETE", `/players/u2?occurred_at=${iso(AT + 3 * DAY)}`)).body.deleted).toBe(true);
  });

  it("comes back from a copy, never earlier than the players who are in it", async () => {
    const { test } = await testOf("clock-copy");
    await test.send("POST", "/clock", { forward_minutes: 30 * 24 * 60 });
    const then = iso(AT + 30 * DAY);
    await test.event("u1", { occurred_at: then, ...GO });
    const lines = (await test.object().exportPart(null)).lines;
    await test.object().wipe();
    expect(await test.inside(({ store }) => store.offset)).toBe(0);
    for (let i = 0; i < 2; i++) await test.object().restorePart(lines);
    expect(await test.inside(({ store }) => [store.offset, store.all("SELECT clock FROM meta")])).toEqual([30 * DAY, [{ clock: 30 * DAY }]]);
    // The day of the copy is still open by its clock, so it has its one timer and no news.
    expect((await timers(test)).filter(({ kind }) => kind === "period").map(({ ref }) => ref)).toEqual(["1:2030-07-10"]);
    expect((await test.send("DELETE", `/players/u1?occurred_at=${then}`)).body.deleted).toBe(true);
  });

  it("goes 400 days ahead at most, and a reset empties the app of players and keeps what is set up", async () => {
    const { test } = await testOf("reset");
    await test.hook();
    await test.event("u1", GO);
    expect((await test.send("POST", "/clock", { forward_minutes: 400 * 24 * 60 })).status).toBe(200);
    expect((await test.send("POST", "/clock", { forward_minutes: 1 })).body.error).toBe("clock_too_far");
    expect((await test.send("POST", "/clock/reset")).body).toEqual({ now: iso(AT), ahead_minutes: 0 });
    const left = await test.inside(({ store }) =>
      Object.fromEntries(["player", "entry", "streak", "balance", "progress", "timer", "outbox", "event_key", "event_log", "board", "rule", "endpoint"].map((table) => [table, store.all(`SELECT 1 FROM ${table}`).length])),
    );
    expect(left).toEqual({ player: 0, entry: 0, streak: 0, balance: 0, progress: 0, timer: 0, outbox: 0, event_key: 0, event_log: 0, board: 1, rule: 3, endpoint: 1 });
    expect((await test.event("u1", GO)).status).toBe(200);
  });
});

describe("the test app", () => {
  const rows = async (query: string, ...values: string[]) => (await env.DB.prepare(query).bind(...values).all()).results;

  it("is made once, with the setup and no players, and takes no place among the apps", async () => {
    const live = await newApp("made", "A".repeat(60));
    await live.send("POST", "/setup", SETUP);
    await live.event("u1", GO);
    await live.hook();
    const test = (await createTestApp(env, actor("made"), live.app)) as App;
    expect(test).toMatchObject({ name: `${"A".repeat(53)} (test)`, test_of: live.app.id, workspace: "made" });
    expect(((await createTestApp(env, actor("made"), live.app)) as App).id).toBe(test.id);
    const made = await withKey(test);
    expect((await made.send("GET", "/setup")).body).toEqual((await live.send("GET", "/setup")).body);
    // No players and no webhook: a test must not call the live server.
    expect(await made.inside(({ store }) => [store.all("SELECT 1 FROM player"), store.all("SELECT 1 FROM endpoint")])).toEqual([[], []]);
    expect(await createTestApp(env, actor("made"), test)).toBe(null);

    await env.DB.prepare("UPDATE workspace SET limits_json = '{\"apps\":3}' WHERE id = 'made'").run(); // Room for three, as the desk can write it.
    expect((await createApp(env.DB, actor("made"), "Second"))!.name).toBe("Second");
    expect((await createApp(env.DB, actor("made"), "Third"))!.name).toBe("Third");
    expect(await createApp(env.DB, actor("made"), "Fourth")).toBe(null);
  });

  it("goes with its live app", async () => {
    const live = await newApp("goes");
    await live.send("POST", "/setup", SETUP);
    const test = await withKey((await createTestApp(env, actor("goes"), live.app)) as App);
    await test.event("u1", GO);
    await deleteApp(env, live.app);
    expect(await rows("SELECT 1 FROM app WHERE workspace = 'goes'")).toEqual([]);
    expect(await rows("SELECT 1 FROM api_key WHERE app = ?", test.app.id)).toEqual([]);
    expect(await test.inside((_, { sql }) => sql.exec("SELECT name FROM sqlite_master WHERE name = 'player'").toArray())).toEqual([]);
    expect((await test.send("GET", "/setup")).body.error).toBe("bad_key");
  });

  it("is made 5 times a day at most, so that a new one is no way around its budget", async () => {
    const live = await newApp("often");
    for (let i = 0; i < 5; i++) await deleteApp(env, (await createTestApp(env, actor("often"), live.app)) as App);
    expect(await createTestApp(env, actor("often"), live.app)).toBe(null);
    expect(await appIn(env.DB, actor("often"), live.app.id)).not.toBe(null);
  });
});

describe("the prizes of a period", () => {
  const PRIZES = [{ to: 1, currency: "coins", amount: 100 }, { to: 2, currency: "coins", amount: 20 }];
  const PAID = { currencies: [{ key: "coins", title: "Coins" }], boards: [{ ...BOARD, prizes: PRIZES }] };
  const ledger = (made: Made) =>
    made.inside(({ store }) =>
      store.all<{ player: string; amount: number; why: string }>("SELECT external_id AS player, amount, why FROM ledger JOIN player ON player.number = ledger.player ORDER BY external_id"),
    );
  const score = (made: Made, player: string, points: number) => made.event(player, { scores: [{ board: "day", score: points }] });

  it("are paid once with period.closed: to all who share a place, and to no hidden player", async () => {
    const made = await newApp("prizes");
    expect((await made.send("POST", "/setup", PAID)).body.saved).toBe(true);
    await made.hook();
    // u4 is third best and hidden, and keeps that place. u5 comes after them all.
    for (const [player, points] of [["u1", 50], ["u2", 40], ["u3", 40], ["u4", 35], ["u5", 30]] as const) await score(made, player, points);
    expect((await made.send("PUT", "/players/u4/hidden", { from: "public" })).status).toBe(200);
    vi.setSystemTime(TOLD - 1);
    await made.alarm();
    expect(await ledger(made)).toEqual([]);
    vi.setSystemTime(TOLD);
    await made.alarm();
    const paid = [["u1", 100], ["u2", 20], ["u3", 20]].map(([player, amount]) => ({ player, amount, why: "prize:day" }));
    expect(await ledger(made)).toEqual(paid);
    expect(JSON.parse(posts[0]!.body)).toMatchObject({ type: "period.closed", data: { of: 5 } });
    expect((await made.send("GET", "/players/u1/progress")).body.currencies).toMatchObject([{ currency: "coins", balance: 100 }]);
    // A result of that day that comes now is too late for the board, and nothing pays again.
    await made.event("u6", { occurred_at: iso(Date.parse("2030-06-10T23:00:00Z")), scores: [{ board: "day", score: 99 }] });
    vi.setSystemTime(TOLD + DAY);
    await made.alarm();
    expect(await ledger(made)).toEqual(paid);
  });

  it("are paid once at the end of a board that runs once, and nothing comes after", async () => {
    const [starts, ends] = [AT + HOUR, AT + 3 * HOUR + 30 * MINUTE];
    const cup = { key: "cup", title: "Cup", mode: "best", period: "once", starts: iso(starts), ends: iso(ends), prizes: PRIZES };
    const made = await newApp("once");
    const saved = await made.send("POST", "/setup", { ...PAID, boards: [cup] });
    expect(saved.body.setup ?? saved.body).toMatchObject({ saved: true });
    expect((await made.send("GET", "/catalog")).body.apps[0].has).toContainEqual(expect.objectContaining({ key: "cup", period: "once", starts: iso(starts), ends: iso(ends) }));
    await made.hook();
    const play = async (player: string, score: number, at = Date.now()) => (await made.event(player, { occurred_at: iso(at), scores: [{ board: "cup", score }] })).body.scores[0];
    const top = async () => (await made.send("GET", "/boards/cup/top")).body;
    expect(await play("u1", 9)).toMatchObject({ result: "refused", reason: "not_open_yet" });
    expect(await top()).toMatchObject({ period: ["2030-06-10"], of: 0 });
    vi.setSystemTime(starts);
    expect(await play("u1", 50)).toMatchObject({ period: "2030-06-10", result: "counted" });
    await play("u2", 40);
    const { lines, next } = await made.inside(({ store }) => exportPart(store, null));
    expect(next).toBeNull();
    vi.setSystemTime(ends + MINUTE);
    expect(await play("u3", 99)).toMatchObject({ result: "refused", reason: "closed" });
    vi.setSystemTime(ends + 5 * MINUTE - 1);
    await made.alarm();
    expect(posts).toEqual([]);
    vi.setSystemTime(ends + 5 * MINUTE);
    await made.alarm();
    const paid = [{ player: "u1", amount: 100, why: "prize:cup" }, { player: "u2", amount: 20, why: "prize:cup" }];
    expect(await ledger(made)).toEqual(paid);
    expect(posts.map(({ body }) => JSON.parse(body))).toMatchObject([{ type: "period.closed", data: { board: "cup", period: "2030-06-10", of: 2 } }]);
    vi.setSystemTime(ends + 40 * DAY);
    await made.alarm();
    expect([posts.length, await ledger(made), (await top()).of]).toEqual([1, paid, 2]);

    // A copy from before the end, loaded twice: the prizes come once, and no second message.
    const back = await newApp("once-back");
    for (let i = 0; i < 2; i++) await back.object().restorePart(['{"hold":true}', ...lines, '{"sweep":true}']);
    expect(await ledger(back)).toEqual(paid);
    expect(posts.length).toBe(1);
  });

  it("need a currency that is on when they are saved, in every way of saving, and pay nothing once it is off", async () => {
    const made = await newApp("prizes-currency");
    const board = (currency: string) => ({ boards: [{ ...BOARD, prizes: [{ to: 1, currency, amount: 5 }] }] });
    expect((await made.send("POST", "/boards", board("coins"))).body).toMatchObject({ error: "unknown_currency" });
    expect((await made.send("POST", "/setup", board("coins"))).body).toMatchObject({ error: "unknown_currency" });
    expect((await made.send("GET", "/boards")).body.boards).toEqual([]);
    expect((await made.send("POST", "/setup", PAID)).body.saved).toBe(true);
    expect((await made.send("POST", "/setup", { currencies: [{ key: "coins", title: "Coins", off: true }] })).body.saved).toBe(true);
    // Prizes that the board has already stay, so the board still saves as it is.
    expect((await made.send("POST", "/setup", { boards: PAID.boards })).body).toMatchObject({ saved: true });
    expect((await made.send("POST", "/boards", { boards: PAID.boards })).body).toMatchObject({ saved: true, boards: [{ result: "same" }] });
    expect((await made.send("POST", "/boards", board("coins"))).body).toMatchObject({ error: "unknown_currency" });
    await score(made, "u1", 5);
    vi.setSystemTime(TOLD);
    await made.alarm();
    expect(await ledger(made)).toEqual([]);
  });

  it("can be an item, and come once, also from a copy of before", async () => {
    const made = await newApp("prizes-item");
    expect((await made.send("POST", "/setup", { boards: [BOARD] })).body.saved).toBe(true);
    await made.inside(({ store }) => store.change(store.now(), () => {
      saveRule(store, "items", { key: "gem", title: "Gem", off: false, ...{ stack: true } });
      store.all("UPDATE board SET settings_json = json_set(settings_json, '$.prizes', json(?))", JSON.stringify([{ to: 1, item: "gem", amount: 3 }]));
    }));
    await score(made, "u1", 5);
    vi.setSystemTime(TOLD);
    await made.alarm();
    const log = () => made.inside(({ store }) => store.all("SELECT amount, why FROM owned_log"));
    expect(await log()).toEqual([{ amount: 3, why: "prize:day" }]);
    await made.inside(({ store }) => store.change(store.now(), () => setTimer(store, "prize", "1:2030-06-10", TOLD)));
    await made.alarm();
    expect(await log()).toEqual([{ amount: 3, why: "prize:day" }]);
  });

  it("come back with a copy of the app, before their currency does", async () => {
    const made = await newApp("prizes-copy");
    expect((await made.send("POST", "/setup", PAID)).body.saved).toBe(true);
    const { lines, was } = await made.inside(({ store }) => ({ lines: exportPart(store, null).lines, was: listBoards(store) }));
    const back = await appObject(env, { id: "prizes-copy-back", jurisdiction: "eu" });
    await runInDurableObject(back, ({ store }) => {
      restorePart(store, lines, store.now());
      expect(listBoards(store)).toEqual(was);
    });
  });

  it("go to a test app with its setup, and are paid when its clock is moved past the end", async () => {
    const live = await newApp("prizes-test");
    expect((await live.send("POST", "/setup", PAID)).body.saved).toBe(true);
    const test = await withKey((await createTestApp(env, actor("prizes-test"), live.app)) as App);
    await score(test, "u1", 5);
    expect((await test.send("POST", "/clock", { forward_minutes: 2 * 24 * 60 })).status).toBe(200);
    expect(await ledger(test)).toEqual([{ player: "u1", amount: 100, why: "prize:day" }]);
  });

  describe("in a copy where the period was open", () => {
    const LEVELS = { ...PAID, currencies: [{ key: "coins", title: "Coins", levels: { first: 50 } }] };
    const dated = (made: Made) =>
      made.inside(({ store }) => store.all<{ player: string; amount: number; at: number }>("SELECT external_id AS player, amount, at FROM ledger JOIN player ON player.number = ledger.player ORDER BY external_id, at"));
    const balances = (made: Made) =>
      made.inside(({ store }) => store.all<{ player: string; amount: number }>("SELECT external_id AS player, amount FROM balance JOIN player ON number = player ORDER BY external_id"));
    const types = () => posts.map(({ body }) => JSON.parse(body).type).sort();
    /** All pieces of an export. `between` runs after the first one. */
    const copyOf = (made: Made, between?: () => Promise<unknown>) =>
      (async () => {
        const lines: string[] = [];
        for (let next: string | null = null, first = true; first || next; first = false) {
          const part: { lines: string[]; next: string | null } = await made.inside(({ store }) => exportPart(store, next, { bytes: 1, players: 1, keys: 1, deleted: 1 }));
          lines.push(...part.lines);
          next = part.next;
          if (first) await between?.();
        }
        return lines;
      })();
    const HOLD = '{"hold":true}';
    const SWEEP = '{"sweep":true}';

    it("are paid once by a restore after it closed, without a second message and not to a deleted player", async () => {
      const made = await newApp("prizes-restored");
      await made.send("POST", "/setup", LEVELS);
      await made.hook();
      for (const [player, points] of [["gone", 60], ["u1", 50], ["u2", 40]] as const) await score(made, player, points);
      await backUp(env, AT);
      vi.setSystemTime(TOLD);
      await made.alarm();
      expect(types()).toEqual(["level.up", "period.closed"]);
      expect((await made.send("DELETE", `/players/gone?occurred_at=${iso(TOLD)}`)).status).toBe(200);

      vi.setSystemTime(TOLD + 10 * HOUR);
      const paid = [{ player: "u1", amount: 100, at: TOLD }, { player: "u2", amount: 20, at: TOLD }];
      // The second time from the same copy, and it starts from an empty app again.
      for (let i = 0; i < 2; i++) {
        await restoreApp(env, made.app, "2030-06-10");
        expect(await dated(made)).toEqual(paid);
        expect(await timers(made)).toEqual([]);
      }
      // A copy from after the payment pays nothing more.
      await backUp(env, Date.now());
      await restoreApp(env, made.app, "2030-06-11");
      vi.setSystemTime(TOLD + 2 * DAY);
      await made.alarm();
      expect(await dated(made)).toEqual(paid);
      expect(await balances(made)).toEqual(paid.map(({ player, amount }) => ({ player, amount })));
      expect(types()).toEqual(["level.up", "period.closed"]);

      // One that stops half way leaves every timer stopped, until the next one ends.
      const name = `apps/${made.app.id}/2030-06-10.jsonl`;
      const lines = (await (await env.BACKUPS.get(name))!.text()).split("\n");
      await env.BACKUPS.put(name, '{"open_period":{"board":"nowhere","period":"2030-06-10"}}');
      await expect(restoreApp(env, made.app, "2030-06-10")).rejects.toThrow("does not have");
      expect(await timers(made)).toMatchObject([{ kind: "hold" }]);

      // The next one that ends starts them again. A copy without an open period pays nothing.
      expect(lines).toContain('{"open_period":{"board":"day","period":"2030-06-10"}}');
      await env.BACKUPS.put(name, lines.filter((line) => !line.startsWith('{"open_period"')).join("\n"));
      await restoreApp(env, made.app, "2030-06-10");
      expect(await dated(made)).toEqual([]);
    });

    it("are paid once when the period closed while the copy was made, and when the copy is loaded twice", async () => {
      const made = await newApp("prizes-meanwhile");
      await made.send("POST", "/setup", PAID);
      for (const [player, points] of [["u1", 50], ["u2", 40]] as const) await score(made, player, points);
      const during = await copyOf(made, async () => {
        vi.setSystemTime(TOLD + 1000);
        await made.alarm();
      });
      expect((await balances(made)).length).toBe(2);
      const back = await newApp("prizes-meanwhile-back");
      vi.setSystemTime(TOLD + HOUR);
      for (let i = 0; i < 2; i++) await back.object().restorePart([HOLD, ...during, SWEEP]);
      expect(await dated(back)).toEqual([{ player: "u1", amount: 100, at: TOLD + 1000 }, { player: "u2", amount: 20, at: TOLD + 1000 }]);
    });

    it("are paid once when the prize is a bundle, which has no line of its own", async () => {
      const made = await newApp("prizes-bundle");
      const chest = { key: "chest", title: "Chest", holds: [{ currency: PAID.currencies[0]!.key, amount: 20 }] };
      await made.send("POST", "/setup", { ...PAID, items: [chest], boards: [{ ...PAID.boards[0], prizes: [{ to: 1, item: "chest", amount: 1 }] }] });
      await score(made, "u1", 50);
      const during = await copyOf(made, async () => {
        vi.setSystemTime(TOLD + 1000);
        await made.alarm();
      });
      expect(await balances(made)).toEqual([{ player: "u1", amount: 20 }]);
      const back = await newApp("prizes-bundle-back");
      vi.setSystemTime(TOLD + HOUR);
      await back.object().restorePart([HOLD, ...during, SWEEP]);
      expect(await balances(back)).toEqual([{ player: "u1", amount: 20 }]);
    });

    it("are paid for each of two periods that were open, also when the copy is loaded twice", async () => {
      const made = await newApp("prizes-two");
      await made.send("POST", "/setup", { ...PAID, boards: [{ ...PAID.boards[0], closes_after: 3 * 24 * 60 }] });
      await score(made, "u1", 5);
      vi.setSystemTime(AT + DAY);
      await score(made, "u1", 5);
      const lines = await copyOf(made);
      const back = await newApp("prizes-two-back");
      vi.setSystemTime(AT + 9 * DAY);
      for (let i = 0; i < 2; i++) await back.object().restorePart([HOLD, ...lines, SWEEP]);
      const due = Date.parse("2030-06-14T00:05:00Z");
      expect(await dated(back)).toEqual([due, due + DAY].map((at) => ({ player: "u1", amount: 100, at })));
      expect(await balances(back)).toEqual([{ player: "u1", amount: 200 }]);
    });

    it("go to nobody whose deletion arrives while the restore runs", async () => {
      const made = await newApp("prizes-deleted");
      await made.send("POST", "/setup", PAID);
      for (const [player, points] of [["u1", 50], ["u2", 40]] as const) await score(made, player, points);
      const lines = await copyOf(made);
      const back = await newApp("prizes-deleted-back");
      vi.setSystemTime(TOLD + HOUR);
      await back.object().restorePart([HOLD, ...lines]);
      const deleted = { hash: await back.object().hashOf("u1"), at: Date.now(), received: Date.now() };
      await back.object().restorePart([JSON.stringify({ deleted }), SWEEP]);
      expect(await dated(back)).toEqual([{ player: "u2", amount: 100, at: TOLD }]);
      // The sums of the app name nobody, and would still count a prize that u1 got before they went.
      expect(await back.inside(({ store }) => store.all("SELECT given FROM flow"))).toEqual([{ given: 100 }]);
    });

    it("wait for the end of a restore when the period closes while it runs, and then its message goes out", async () => {
      const made = await newApp("prizes-during");
      await made.send("POST", "/setup", PAID);
      await made.hook();
      for (const [player, points] of [["u1", 50], ["u2", 40]] as const) await score(made, player, points);
      const lines = await copyOf(made);
      const back = await newApp("prizes-during-back");
      vi.setSystemTime(TOLD - 1000);
      const half = lines.findIndex((line) => line.startsWith('{"player":"u2"'));
      await back.object().restorePart([HOLD, ...lines.slice(0, half)]);
      vi.setSystemTime(TOLD + 1000);
      await back.alarm();
      expect([await dated(back), posts]).toEqual([[], []]);
      await back.object().restorePart(lines.slice(half));
      await back.object().restorePart([SWEEP]);
      await back.alarm();
      expect((await dated(back)).map(({ player, amount }) => [player, amount])).toEqual([["u1", 100], ["u2", 20]]);
      expect(posts.map(({ body }) => JSON.parse(body))).toMatchObject([{ type: "period.closed", data: { of: 2 } }]);
    });
  });
});

describe("the old periods of a board that keeps only some", () => {
  const KEPT = { key: "day", title: "Day", mode: "best", period: "day", keep_periods: 10, segment: true, ties: "tiebreak" };
  const dayOf = (back: number) => iso(AT - back * DAY).slice(0, 10);
  /** Results of these players on each of these days, before the board gets the number. */
  const played = async (made: Made, days: number[], players = 3, board: object = KEPT) => {
    expect((await made.send("POST", "/boards", { boards: [{ ...board, keep_periods: null }] })).status).toBe(200);
    for (const back of days) {
      const entries = Array.from({ length: players }, (_, i) => ({ player: `u${i + 1}`, occurred_at: iso(AT - back * DAY), score: 10 + (i >> 1), tiebreak: i, segment: i % 2 ? "PT" : "US" }));
      expect((await made.send("POST", "/import", { board: "day", entries })).body.counted).toBe(players);
    }
    expect((await made.send("POST", "/boards", { boards: [board] })).status).toBe(200);
  };
  const left = (made: Made, table = "entry") => made.inside(({ store }) => store.all<{ period: string }>(`SELECT DISTINCT period FROM ${table} ORDER BY period DESC`).map(({ period }) => period));
  const days = (made: Made) => made.inside(({ store }) => store.all<{ period: string }>("SELECT DISTINCT period FROM entry ORDER BY period DESC").map(({ period }) => Math.round((Date.parse(dayOf(0)) - Date.parse(period)) / DAY)));

  it("go with their counts, their marks and what they gave to teams, and the last ones stay", async () => {
    const made = await newApp("old-periods");
    await made.send("POST", "/setup", { teams: { size: 5 } });
    const board = { ...KEPT, teams: true, unusual: 4 };
    await played(made, [0, 1, 9, 10, 11, 40, 400], 3, board);
    // One of them is hidden from everyone, so their entries are in the pool below 0.
    expect((await made.send("PUT", "/players/u3/hidden", { from: "everyone" })).status).toBe(200);
    await made.inside(({ store }) =>
      store.change(AT, () => {
        for (const back of [10, 11]) {
          store.all("INSERT INTO team_part (team, board, period, player, score) VALUES (1, 1, ?1, 1, 5), (1, -1, ?1, 3, 5)", dayOf(back));
          store.all("INSERT INTO team_score (team, board, period, score) VALUES (1, 1, ?, 5)", dayOf(back));
          store.all("INSERT INTO unusual (board, player, period, score, tenths, at) VALUES (1, ?, ?, 5, 50, ?)", back, dayOf(back), AT);
        }
      }),
    );
    await made.alarm();
    expect(await days(made)).toEqual([0, 1, 9, 10]);
    for (const table of ["tally", "tally_tie"]) expect(await left(made, table), table).toEqual([0, 1, 9, 10].map(dayOf));
    for (const table of ["team_part", "team_score", "unusual"]) expect(await left(made, table), table).toEqual([dayOf(10)]);
    expect((await made.send("GET", "/players/u1")).body.entries.map(({ period }: { period: string }) => period).sort()).toEqual([10, 9, 1, 0].map(dayOf));
    expect((await made.send("GET", "/boards/day/periods")).body.periods.length).toBe(4);
    // It counts as the app's use, and a second look on the same day does nothing.
    expect(await made.inside(({ store }) => clean(store, store.now()))).toBe(false);
    // The next day takes the next one.
    vi.setSystemTime(AT + DAY);
    await made.alarm();
    expect(await days(made)).toEqual([0, 1, 9]);
  });

  it("all stay without the number and while the board is closed", async () => {
    const made = await newApp("old-periods-stay");
    await played(made, [0, 40, 400]);
    await made.send("POST", "/boards", { boards: [{ ...KEPT, archived: true }] });
    await made.alarm();
    expect(await days(made)).toEqual([0, 40, 400]);
    await made.send("POST", "/boards", { boards: [{ ...KEPT, archived: false, keep_periods: null }] });
    vi.setSystemTime(AT + DAY);
    await made.alarm();
    expect((await days(made)).length).toBe(3);
  });

  it("stay as long as a late event can reach them, whatever the number", async () => {
    const at = Date.parse("2030-06-10T12:00:00Z");
    const from = (more: object) => staysFrom({ ...KEPT, closes_after: 0, archived: false, ...more } as never, at);
    expect([from({ keep_periods: 1 }), from({ keep_periods: 1, closes_after: 2 * 24 * 60 }), from({ keep_periods: 30 })]).toEqual(["2030-06-02", "2030-05-31", "2030-05-11"]);
    expect([from({ period: "week", keep_periods: 2 }), from({ period: "month", keep_periods: 3 }), from({ period: "month", keep_periods: 1 })]).toEqual(["2030-05-27", "2030-03-01", "2030-05-01"]);
    const season = { period: "season", season_start: "2030-01-01", season_days: 28 };
    expect([from({ ...season, keep_periods: 2 }), from({ ...season, keep_periods: 5 }), from({ ...season, keep_periods: 6 })]).toEqual(["2030-03-26", "2030-01-01", null]);
    expect([from({ keep_periods: null }), from({ archived: true })]).toEqual([null, null]);

    const made = await newApp("old-periods-late");
    await played(made, [6, 7, 8, 9], 2, { ...KEPT, keep_periods: 1 });
    await made.alarm();
    expect(await days(made)).toEqual([6, 7, 8]);
    // The oldest event that we take still finds everybody of its day.
    const late = { occurred_at: iso(AT - 7 * DAY + MINUTE), scores: [{ board: "day", score: 5, tiebreak: 0 }] };
    expect((await made.event("late", late)).body.scores).toMatchObject([{ period: dayOf(7), result: "counted" }]);
    const { of, list } = await made.inside(({ store }) => top(store, boardFor(store, "day")!, { periods: [dayOf(7)] }, 10));
    expect([of, list.at(-1)]).toMatchObject([3, { player: "late", place: 3 }]);
  });

  it("wait for a prize, the news of their end and a score without an answer", async () => {
    const made = await newApp("old-periods-wait");
    await played(made, [20, 21, 22, 23, 24]);
    await made.inside(({ store }) =>
      store.change(AT, () => {
        store.all("INSERT INTO timer (kind, ref, due) VALUES ('prize', ?, ?), ('period', ?, ?)", `1:${dayOf(24)}`, AT + DAY, `1:${dayOf(23)}`, AT + DAY);
        store.all("INSERT INTO waiting_score (id, player, board, period, score, at, ends, bytes, proof) VALUES ('w', 1, 1, ?, 5, ?, ?, 1, 'x')", dayOf(22), AT, AT + DAY);
        store.all("INSERT INTO outbox (number, endpoint, kind, body, state, due, ends) VALUES (1, 'none', 'period.closed', ?, 'waiting', ?, ?)", JSON.stringify({ data: { board: "day", period: dayOf(21) } }), AT + DAY, AT + DAY);
        expect(dropOldPeriods(store, AT, 100)).toBe(3);
      }),
    );
    expect(await days(made)).toEqual([21, 22, 23, 24]);
    // Nor does any go while half of a copy is loaded.
    await made.inside(({ store }) =>
      store.change(AT, () => {
        for (const table of ["timer", "waiting_score", "outbox"]) store.all(`DELETE FROM ${table}`);
        hold(store, AT);
        expect(dropOldPeriods(store, AT, 100)).toBe(0);
        release(store);
        expect(dropOldPeriods(store, AT, 100)).toBe(12);
      }),
    );
  });

  it("cost nothing for the messages that were sent already", async () => {
    const made = await newApp("old-periods-sent");
    await played(made, [0]);
    await made.inside(({ store }) =>
      store.change(AT, () => {
        store.all("WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000) INSERT INTO outbox (endpoint, kind, body, state, due, ends) SELECT 'none', 'period.closed', ?, 'sent', NULL, ? FROM n", JSON.stringify({ data: { board: "day", period: dayOf(40) } }), AT + DAY);
        const before = store.rowsRead;
        expect(dropOldPeriods(store, AT, 100)).toBe(0);
        expect(store.rowsRead - before).toBeLessThan(50);
      }),
    );
  });

  it("go in pieces, the worst entry first, so that every place that is left is right", async () => {
    const made = await newApp("old-periods-pieces");
    await played(made, [0, 40], 9);
    await made.inside(({ store }) => {
      const board = boardFor(store, "day")!;
      const list = (segment?: string) => top(store, board, { periods: [dayOf(40)], segment }, 100).list.map(({ player, place }) => ({ player, place }));
      const [all, pt] = [list(), list("PT")]; // It also fills the counts in memory.
      for (let gone = 2; gone <= 8; gone += 2) {
        expect(store.change(AT, () => dropOldPeriods(store, AT, 2))).toBe(2);
        expect(list()).toEqual(all.slice(0, 9 - gone));
        expect(list("PT")).toEqual(pt.filter(({ player }) => list().some((one) => one.player === player)));
        expect(top(store, board, { periods: [dayOf(40)] }, 1).of).toBe(9 - gone);
      }
      expect(store.change(AT, () => dropOldPeriods(store, AT, 2))).toBe(1);
      expect([list(), top(store, board, { periods: [dayOf(0)] }, 1).of]).toEqual([[], 9]);
    });
  });

  it("take half of the app's day at most, and go on the next day", async () => {
    const made = await newApp("old-periods-day");
    await played(made, [0, 40], 60);
    const of = () => made.inside(({ store }) => store.all<{ n: number }>("SELECT count(*) AS n FROM entry WHERE period = ?", dayOf(40))[0]!.n);
    const used = () => made.inside(({ store }) => store.today(store.now()).rows_written);
    vi.setSystemTime(AT + DAY);
    await made.inside(({ store }) => {
      while (clean(store, store.now(), null, 400));
    });
    expect([await of() > 0, await of() < 60, (await used()) > 60, (await used()) <= 200]).toEqual([true, true, true, true]);
    vi.setSystemTime(AT + 2 * DAY);
    await made.inside(({ store }) => {
      while (clean(store, store.now(), null, 4000));
    });
    expect(await of()).toBe(0);
  });

  it("do not come back for good with a restore, which goes by the number of now", async () => {
    const made = await newApp("old-periods-restored");
    await played(made, [0, 1, 40], 3, { ...KEPT, keep_periods: null });
    await backUp(env, AT);
    await made.send("POST", "/boards", { boards: [KEPT] });
    await made.alarm();
    expect(await days(made)).toEqual([0, 1]);
    await restoreApp(env, made.app, dayOf(0));
    expect((await made.send("GET", "/setup")).body.boards[0].keep_periods).toBe(10);
    await made.alarm();
    expect(await days(made)).toEqual([0, 1]);
    // After a mistake: all periods again, and then the copy.
    await made.send("POST", "/boards", { boards: [{ ...KEPT, keep_periods: null }] });
    await restoreApp(env, made.app, dayOf(0));
    await made.alarm();
    expect(await days(made)).toEqual([0, 1, 40]);
  });

  it("cannot be imported again, and the number needs a board that starts again", async () => {
    const made = await newApp("old-periods-import");
    await played(made, [0]);
    const load = (back: number) => made.send("POST", "/import", { board: "day", entries: [{ player: "u1", occurred_at: iso(AT - back * DAY), score: 1, tiebreak: 1 }] });
    expect([(await load(10)).body.counted, (await load(11)).body.error]).toEqual([1, "not_recent"]);
    for (const wrong of [{ period: "all" }, { period: "last_7_days" }, { one_period: true }, { period: "once", starts: iso(AT), ends: iso(AT + DAY) }]) {
      const { body } = await made.send("POST", "/boards", { boards: [{ key: "x", title: "X", mode: "best", period: "day", keep_periods: 5, ...wrong }] });
      expect(JSON.stringify(body), JSON.stringify(wrong)).toContain("keep_periods");
      expect(body.error).toBe("bad_request");
    }
    const says = async (more: object) => (await made.send("POST", "/boards", { check: true, boards: [{ ...KEPT, ...more }] })).body.boards[0].reads;
    expect(await says({ keep_periods: 30 })).toContain("It keeps the current day and the 30 days before it. Older results are deleted for good.");
    expect(await says({ keep_periods: 1 })).toContain("the one before it. Older results are deleted for good. Each day stays for at least 8 days");
    expect(await says({ keep_periods: null })).not.toContain("deleted for good");
  });
});
