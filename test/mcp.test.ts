import { createHash } from "node:crypto";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, inject, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { LIVE } from "../worker/app-object/board";
import type { App } from "../worker/apps";
import { APP_TABLES } from "../worker/end-dates";
import type { Role } from "../worker/gate";
import { GUIDE, MAKE_KEY, guide } from "../worker/guide";
import { mcpHandler } from "../worker/mcp";
import { SETUP_BYTES } from "../worker/numbers";
import { REASONS } from "../worker/reasons";
import { board, setup } from "../worker/schemas";
import { Agent, MCP, Person, SITE, call, countingLimit, forgetKeys, worker } from "./agent";
import { authenticator } from "./authenticator";
import type { Made } from "./node";
import { room } from "./room";

const ann = new Agent("Ann's agent");
const bob = new Agent("Bob's agent");
beforeAll(async () => {
  // Sign-up is closed to addresses that are not listed. Some tests bring a person of their own.
  await ann.ask(new Person("ann@scoreroost.test"));
  await bob.ask(new Person("bob@scoreroost.test"));
});

const newKey = () => {
  const key = `sr_sk_${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")}`;
  return { key, prefix: key.slice(0, 12), hash: createHash("sha256").update(key).digest("hex") };
};
const v1 = (key: string, method: string, path: string, body?: object, headers = {}) =>
  worker(`${SITE}/v1${path}`, { method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...headers }, body: body && JSON.stringify(body) });
const daily = { key: "daily", title: "Daily puzzle", mode: "first", period: "day", closes_after: 3600, segment: true };
const days = { key: "days", title: "Days in a row", on: "solved" };
const kinds = [{ name: "daily", plays: 100, actions: [{ name: "level_started" }] }];
const farm = { key: "help", title: "Help the farm", on: "solved", do: [{ act: "friend_helped", amount: 1, app: "F".repeat(16) }] };

/** The code samples of one topic of the guide, in one language. */
const blocks = (topic: keyof typeof GUIDE, language: string) => [...guide(topic, SITE).matchAll(new RegExp("```" + language + "\\n([\\s\\S]*?)```", "g"))].map(([, code]) => code!);

/** Runs one sample as it stands, with the keys that it takes from the environment. `said` has the answers of its calls. */
function runner(keys: Record<string, string>, pk = "") {
  const said: any[] = [];
  /** `names` are what the sample takes from the game, and `give` what the test reads from it. */
  const run = async (code: string, names: Record<string, unknown> = {}, give = "undefined") => {
    said.length = 0;
    const send = async (url: string, init?: RequestInit) => {
      const res = await worker(url.replace("PUBLIC_KEY", pk), { ...init, headers: { Origin: "https://game.example", ...(init?.headers as object) } });
      said.push(await res.clone().json());
      return res;
    };
    const given = { ...names, fetch: send, process: { env: keys } };
    // The samples wait at their top, so each one runs inside a function that may.
    return new Function(...Object.keys(given), `return (async () => {\n${code}\nreturn ${give};\n})();`)(...Object.values(given));
  };
  return { run, said };
}

it("shows 41 tools that say what they do, and none that sends a score, imports, pays or deletes a player or an app", async () => {
  const client = await ann.connect();
  const { tools } = await client.listTools();
  expect(client.getInstructions()).toContain("get_status");
  await client.close();
  expect(tools.map(({ name }) => name).sort()).toEqual(["add_key", "add_public_key", "change_public_key", "close_room", "count_segments", "crashes", "create_app", "create_test_app", "delete_news", "get_limits", "get_profile", "get_setup", "get_stats", "get_status", "get_studio", "gift_codes", "guide", "list_events", "list_news", "make_link", "move_clock", "play", "push_stats", "read_board", "revoke_key", "revoke_public_key", "rooms", "rotate_key", "save_app", "save_boards", "save_news", "save_profile", "save_setup", "save_studio", "save_webhook", "set_counter", "signing_keys", "simulate", "tournaments", "try_check", "use_webhook"]);
  for (const { name, title, description, annotations, inputSchema } of tools) {
    expect(title, name).toBeTruthy();
    expect(description!.length, name).toBeGreaterThan(40);
    expect(annotations, name).toMatchObject({ readOnlyHint: ["guide", "get_status", "get_studio", "get_limits", "get_profile", "get_setup", "get_stats", "read_board", "list_events", "list_news", "push_stats", "rooms"].includes(name), openWorldHint: false });
    expect(inputSchema.additionalProperties, name).toBe(false);
  }
  // An agent reads the whole list when it connects. The form of a setup is by far the longest part, so it stands there once.
  const long = Object.fromEntries(tools.map((tool) => [tool.name, JSON.stringify(tool).length]));
  expect(long.save_setup).toBeLessThan(100_000);
  for (const [name, size] of Object.entries(long)) if (name !== "save_setup") expect(size, name).toBeLessThan(10_000);
  const boards = tools.find(({ name }) => name === "save_boards")!.inputSchema.properties!.boards as { items: { required: string[] } };
  expect(boards.items.required).toEqual(["key", "title", "mode"]); // The rest has defaults, so an agent need not send it.
});

it("goes from nothing to a counted score with one agent, and says each next step", async () => {
  expect((await ann.use("get_status")).body).toEqual({ access: "read and write", studio: { name: "My studio", role: "owner" }, apps: [], next: expect.stringContaining("create_app") });
  const { body: app } = await ann.use("create_app", { name: "Puzzle" });
  expect((await ann.use("create_app", { name: "Puzzle" })).body.app).toBe(app.app);
  const status = async () => (await ann.use("get_status", { app: app.app })).body;
  expect((await status()).next).toContain("save_boards");

  const checked = await ann.use("save_boards", { app: app.app, boards: [daily], check: true });
  expect(checked.body).toMatchObject({ saved: false, boards: [{ key: "daily", reads: expect.stringContaining("Only their first score counts.") }] });
  expect((await status()).boards).toEqual([]);
  expect((await ann.use("save_boards", { app: app.app, boards: [daily] })).body.saved).toBe(true);
  expect((await status()).next).toContain("add_key");

  const { key, prefix, hash } = newKey();
  const added = await ann.use("add_key", { app: app.app, name: "live server", prefix, hash });
  expect(added.body).toMatchObject({ added: true, prefix });
  // The same call again changes nothing, and says what is really stored.
  expect((await ann.use("add_key", { app: app.app, name: "renamed", prefix: "sr_sk_AAAAAA", hash })).body).toMatchObject({ added: true, name: "live server", prefix });
  expect((await status()).next).toContain("has not called us");

  const send = (player: string, id: string, more = {}) =>
    v1(key, "POST", "/events", { player, occurred_at: new Date().toISOString(), segment: "PT", scores: [{ board: "daily", score: 7 }], ...more }, { "Idempotency-Key": id });
  await send("p0", "r0", { scores: [{ board: "dayli", score: 9 }] });
  expect((await status()).next).toContain("no board has an entry");
  expect((await send("p1", "r1")).status).toBe(200);
  await send("p1", "r2", { scores: [{ board: "daily", score: 9 }] });
  await send("p2", "r3", { scores: [{ board: "dayli", score: 9 }] });
  await send("p3", "r4", { scores: [{ board: "daily", score: 9, period: "2020-01-01" }] });
  const events = (await ann.use("list_events", { app: app.app })).body.events;
  expect(events).toMatchObject([
    { scores: [{ board: "daily", period: "2020-01-01", result: "refused", reason: "closed", message: REASONS.closed }] },
    { result: "refused", board: "dayli", reason: "unknown_board", message: REASONS.unknown_board },
    { scores: [{ board: "daily", result: "kept" }] },
    { scores: [{ board: "daily", result: "counted" }] },
    { result: "refused", reason: "unknown_board" },
  ]);
  const refused = (await ann.use("list_events", { app: app.app, refused: true, limit: 2 })).body.events;
  expect(refused).toEqual([events[0], events[1]]); // A board that refused, and an event that was refused as a whole.
  // One that is too old was looked at, so it is listed. One that we could not read is not.
  await send("p4", "r5", { occurred_at: "2020-01-01T00:00:00Z" });
  await send("p4", "r6", { scores: "x" });
  const [old, before] = (await ann.use("list_events", { app: app.app })).body.events;
  expect([old, before]).toEqual([{ received_at: expect.any(String), result: "refused", board: null, reason: "too_old", message: REASONS.too_old }, events[0]]);
  // A look is no event but counts as one, so it has a line, and no line names the player.
  expect((await v1(key, "PUT", "/players/p1", { look: { avatar: 2 }, occurred_at: new Date().toISOString() })).status).toBe(200);
  const [look] = (await ann.use("list_events", { app: app.app })).body.events;
  expect(look).toEqual({ received_at: expect.any(String), call: "look", did: "set a player's look, name, platform or sign-in, or said they opened the game" });
  expect((await ann.use("list_events", { app: app.app, refused: true })).body.events[0]).toEqual(old);
  expect((await ann.use("read_board", { app: app.app, board: "dayli" })).body).toEqual({ error: "unknown_board", message: "This app has no board with this key. It has `daily`.", board: "dayli" });
  const daily1 = (await ann.use("read_board", { app: app.app, board: "daily" })).body;
  expect(daily1).toMatchObject({ players: 1, list: [{ place: 1, score: 7, handle: expect.any(String) }] });
  expect(daily1).not.toHaveProperty("since");
  const hot = await ann.use("save_boards", { app: app.app, boards: [{ key: "hot", title: "Hot", mode: "best", period: "last_24_hours" }], check: true });
  expect(hot.body.boards[0].reads).toContain("Only the last 24 hours count.");
  const { body: other } = await ann.use("create_app", { name: "Rolling" });
  await ann.use("save_boards", { app: other.app, boards: [{ key: "hot", title: "Hot", mode: "best", period: "last_24_hours" }] });
  expect((await ann.use("read_board", { app: other.app, board: "hot" })).body).toMatchObject({ period: null, since: expect.stringMatching(/:00:00\.000Z$/), players: 0 });
  expect(await status()).toMatchObject({
    next: expect.stringContaining("All set"),
    api: `${SITE}/v1`,
    boards: [{ key: "daily", locked: true }],
    keys: [{ name: "live server", prefix, kind: "full", last_used: expect.any(String) }],
    players: { total: 2, new_today: 2 },
    today: { events: 7, players: 2, used: null, refused: { closed: 1, unknown_board: 2, too_old: 1 } },
  });
  expect((await ann.use("save_boards", { app: app.app, boards: [{ ...daily, mode: "best" }] })).body).toMatchObject({ error: "board_in_use", board: "daily", fields: ["mode"] });

  expect(await ann.use("revoke_key", { app: app.app, name: "wrong name", prefix })).toMatchObject({ isError: true, body: { error: "no_key" } });
  const next = newKey();
  const rotate = { app: app.app, name: "live server", prefix, new_prefix: next.prefix, hash: next.hash, overlap: true };
  expect((await ann.use("rotate_key", { ...rotate, new_prefix: next.key })).isError).toBe(true);
  expect((await ann.use("rotate_key", rotate)).body).toMatchObject({ rotated: true, name: "live server", prefix: next.prefix, old_key: expect.stringMatching(/^It works until 2.*Z\.$/) });
  expect((await status()).keys).toEqual([
    { name: "live server", prefix, kind: "full", created: expect.any(String), last_used: expect.any(String), stops: expect.stringMatching(/Z$/) },
    { name: "live server", prefix: next.prefix, kind: "full", created: expect.any(String), last_used: null },
  ]);
  expect((await v1(next.key, "GET", "/boards")).status).toBe(200);
  expect((await v1(key, "GET", "/boards")).status).toBe(200);
  // The agent hears that this key still works, and not that there is none.
  expect((await ann.use("rotate_key", { ...rotate, new_prefix: "sr_sk_BBBBBB", hash: "b".repeat(64), overlap: false })).body.error).toBe("rotated_before");
  expect((await ann.use("revoke_key", { app: app.app, name: "live server", prefix })).body).toMatchObject({ revoked: true });
  expect((await v1(key, "GET", "/boards")).status).toBe(401);
  // A key with fewer rights, and none that we do not have.
  const reads = newKey();
  const small = { app: app.app, name: "dashboard", prefix: reads.prefix, hash: reads.hash };
  expect((await ann.use("add_key", { ...small, kind: "admin" })).isError).toBe(true);
  expect((await ann.use("add_key", { ...small, kind: "read" })).body).toMatchObject({ added: true, name: "dashboard", kind: "read" });
  expect((await status()).keys).toMatchObject([{ kind: "full" }, { name: "dashboard", kind: "read" }]);
  expect([(await v1(reads.key, "GET", "/boards")).status, (await v1(reads.key, "POST", "/boards", { boards: [] })).status]).toEqual([200, 403]);
  expect((await ann.use("add_key", { app: app.app, name: "again", prefix, hash })).body.error).toBe("used_before");
  // The trail names the person and the agent.
  const via = ann.store.client.client_id;
  const { results } = await env.DB.prepare("SELECT what, via FROM trail WHERE app = ? ORDER BY id").bind(app.app).all();
  expect(results).toEqual(["app.create", "setup.save +board:daily", "key.add full", "key.rotate", "key.revoke", "key.add read"].map((what) => ({ what, via })));
});

it("gives the same answer for somebody else's app and for one that does not exist", async () => {
  const { body } = await bob.use("create_app", { name: "Bob's game" });
  const { prefix, hash } = newKey();
  const calls: [string, object][] = [
    ["get_status", {}],
    ["save_boards", { boards: [daily] }],
    ["add_key", { name: "x", prefix, hash }],
    ["rotate_key", { name: "x", prefix, new_prefix: "sr_sk_BBBBBB", hash, overlap: false }],
    ["revoke_key", { name: "x", prefix }],
    ["add_public_key", { name: "x", origins: [] }],
    ["revoke_public_key", { key: `sr_pk_${"A".repeat(32)}` }],
    ["read_board", { board: "daily" }],
    ["list_events", {}],
    ["get_stats", {}],
    ["get_setup", {}],
    ["save_setup", { streaks: [days] }],
    ["create_test_app", {}],
    ["save_setup", { complete: true, check: true, replay: true }],
    ["simulate", { days: 1, players: [{ name: "a", plays: 100, actions: [{ name: "go" }] }] }],
    ["save_webhook", { url: "https://game.example/hook", events: ["level.up"] }],
  ];
  for (const [tool, input] of calls) {
    const [theirs, none] = [await ann.use(tool, { app: body.app, ...input }), await ann.use(tool, { app: "A".repeat(16), ...input })];
    expect(theirs, tool).toMatchObject({ isError: true, body: { error: "no_app" } });
    expect(theirs.text, tool).toBe(none.text);
  }
  expect((await ann.use("get_status")).text).not.toContain(body.app);
  await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(body.app).run();
  expect((await bob.use("save_boards", { app: body.app, boards: [daily] })).body.error).toBe("suspended");
});

it("stops a key in a suspended app and in one that is full, as our pages do", async () => {
  const body = (await bob.use("get_status")).body.apps[0]; // The one of the test before: a person makes 5 a day.
  const states = { suspended: "UPDATE app SET status = 'suspended' WHERE id = ?", over_budget: `UPDATE app SET status = 'live', limits_json = '{"requests":{"n":0,"per":"day"}}' WHERE id = ?` };
  for (const [why, change] of Object.entries(states)) {
    await env.DB.prepare("UPDATE app SET status = 'live', limits_json = NULL WHERE id = ?").bind(body.app).run();
    const { prefix, hash } = newKey();
    await bob.use("add_key", { app: body.app, name: why, prefix, hash });
    const { key } = (await bob.use("add_public_key", { app: body.app, name: why, origins: [] })).body;
    await env.DB.prepare(change).bind(body.app).run();
    expect((await bob.use("get_setup", { app: body.app })).body.error).toBe(why);
    expect((await bob.use("revoke_key", { app: body.app, name: why, prefix })).body, why).toMatchObject({ revoked: true });
    expect((await bob.use("revoke_public_key", { app: body.app, key })).body, why).toEqual({ revoked: true, key });
    // Another person's agent still learns nothing of it.
    expect((await ann.use("revoke_key", { app: body.app, name: why, prefix })).body.error).toBe("no_app");
  }
  await env.DB.prepare("UPDATE app SET status = 'live', limits_json = NULL WHERE id = ?").bind(body.app).run();
});

it("never passes on what a player could have written", async () => {
  const { body: app } = await ann.use("create_app", { name: "Marked" });
  await ann.use("save_boards", { app: app.app, boards: [{ key: "b", title: "B", mode: "best" }] });
  const { key, prefix, hash } = newKey();
  await ann.use("add_key", { app: app.app, name: "k", prefix, hash });
  const marks = { player: "MARK-player", look: { l: "MARK-look" }, scores: [{ board: "b", score: 1, show: { s: "MARK-show" } }] };
  const said: unknown[] = [];
  for (const level of ["log", "error", "warn", "info"] as const) vi.spyOn(console, level).mockImplementation((...line) => void said.push(line));
  const send = (event: object, id: string) => v1(key, "POST", "/events", { occurred_at: new Date().toISOString(), ...marks, ...event }, { "Idempotency-Key": id });
  expect((await send({}, "MARK-key")).status).toBe(200);
  expect((await ann.use("save_setup", { app: app.app, names: true, teams: {}, boards: [{ key: "teams", title: "Teams", mode: "total", teams: true }] })).body.saved).toBe(true);
  expect((await v1(key, "PUT", "/teams/MARK-team", { name: "MARK Foxes" })).status).toBe(200);
  expect((await v1(key, "PUT", "/teams/MARK-team/members/MARK-player", {})).status).toBe(200);
  expect((await send({ scores: [{ board: "teams", score: 4 }] }, "MARK-key5")).status).toBe(200);
  await send({ scores: [{ board: "MARK-board", score: 1 }] }, "MARK-key2");
  await send({ "MARK field": 1 }, "MARK-key3");
  expect((await send({ actions: [{ name: "mark-action" }] }, "MARK-key4")).status).toBe(200);
  const answers = await Promise.all([ann.use("get_status", { app: app.app }), ann.use("read_board", { app: app.app, board: "b" }), ann.use("read_board", { app: app.app, board: "teams" }), ann.use("list_events", { app: app.app })]);
  expect(answers[2]!.body.teams).toEqual([{ place: 1, score: 4, handle: expect.any(String), members: 1 }]);
  vi.restoreAllMocks();
  const text = answers.map((answer) => answer.text).join();
  expect(answers.every(({ isError }) => !isError)).toBe(true);
  // The name of a board that does not exist comes from the game's code, not from a player, and it is what the agent has to find.
  expect(text.replaceAll('"board":"MARK-board"', "")).not.toContain("MARK");
  expect(text).not.toContain("mark-action");
  expect(text).not.toContain(hash);
  expect(text).not.toContain(key);
  expect(text).not.toContain("@");
  expect(JSON.stringify(said)).not.toContain("MARK");
});

it("says what names and a board that the game sends to open up, and never answers with a player's name", async () => {
  const eve = new Agent("Eve's agent");
  await eve.ask(new Person("eve@scoreroost.test"));
  const app = (await eve.use("create_app", { name: "Names" })).body.app;
  const client = await eve.connect();
  const { tools } = await client.listTools();
  const instructions = client.getInstructions();
  await client.close();
  const tool = (name: string) => tools.find((one) => one.name === name)!;
  for (const name of ["save_boards", "save_setup"]) {
    for (const word of ["`unchecked: true`", "faked", "Ask the person", "owner or an admin", "Not for games made for children"]) expect(tool(name).description, `${name} ${word}`).toContain(word);
  }
  expect(instructions).toContain("marked `unchecked` (guide `no_server`)");
  for (const word of ["send scores to boards with `unchecked`", "can be faked", "ask the person"]) expect(tool("add_public_key").description, word).toContain(word);
  expect(tool("revoke_public_key").description).toContain("send scores");
  const { description } = tool("save_setup").inputSchema.properties!.names as { description: string };
  for (const word of ["public board", "cannot tell a real name", "deletes every stored name", "Ask the person", "owner or an admin", "Not for games made for children"]) expect(description, word).toContain(word);

  // Somebody who is a member here, with an agent of their own. It reaches the studio that they let it into, so nothing of this app.
  const member = await env.DB.prepare(
    "INSERT INTO member (workspace, user, role, created) SELECT a.workspace, u.id, 'member', ?1 FROM app a, user u WHERE a.id = ?2 AND u.email = 'ann@scoreroost.test' RETURNING workspace, user",
  )
    .bind(Date.now() + 1, app)
    .first<{ workspace: string; user: string }>();
  const open = { key: "open", title: "Open", mode: "best", most: 100, run_code: true, least_seconds: 5, unchecked: true };
  for (const [name, input] of [
    ["save_setup", { app, names: true }],
    ["save_setup", { app, boards: [open] }],
    ["save_boards", { app, boards: [open] }],
    ["get_setup", { app }],
  ] as const) {
    expect((await ann.use(name, input)).body.error, name).toBe("no_app");
  }
  expect((await ann.use("get_status")).text).not.toContain(app);
  await env.DB.prepare("DELETE FROM member WHERE workspace = ? AND user = ?").bind(member!.workspace, member!.user).run();
  const untouched = (await eve.use("get_setup", { app })).body;
  expect([!!untouched.names, untouched.boards]).toEqual([false, []]);

  const leagues = [{ key: "weekly", title: "Weekly", on: "win", tiers: ["Bronze"] }];
  expect((await eve.use("save_setup", { app, names: true, leagues, boards: [{ key: "b", title: "B", mode: "best", public: true }] })).body).toMatchObject({ saved: true, names: { result: "changed" } });
  const { key, prefix, hash } = newKey();
  await eve.use("add_key", { app, name: "server", prefix, hash });
  await eve.use("save_webhook", { app, url: "https://game.example/hooks", events: ["level.up"] });
  const send = (event: object, id: string) =>
    v1(key, "POST", "/events", { player: "p1", occurred_at: new Date().toISOString(), scores: [{ board: "b", score: 5 }], actions: [{ name: "win" }], ...event }, { "Idempotency-Key": id });
  expect((await send({ name: "Zyxmarkname" }, "one")).status).toBe(200);
  await send({ name: "Zyxmarkname two" }, "two"); // Refused: it has a space.
  await send({ name: "Zyxmarkname", scores: [{ board: "nope", score: 1 }] }, "three");
  const object = appObject(env, { id: app, jurisdiction: "eu" });
  await object.reportName((await object.places("p1"))!.handle, "Zyxmarkname", room(1e9));
  expect((await object.reportedNames()).of).toBe(1);
  const test = (await eve.use("create_test_app", { app })).body.app;
  // A test app takes the switch with the setup, and no player with their name.
  expect((await eve.use("get_setup", { app: test })).body.names).toMatchObject({ from: "server", number: "shared" });
  expect(await runInDurableObject(appObject(env, { id: test, jurisdiction: "eu" }), ({ store }) => store.all("SELECT name FROM player"))).toEqual([]);
  const answers = [];
  for (const [name, input] of [
    ["get_status", {}],
    ["get_status", { app }],
    ["get_setup", { app }],
    ["read_board", { app, board: "b" }],
    ["list_events", { app }],
    ["get_stats", { app }],
    ["list_events", { app, refused: true }],
    ["save_setup", { app, complete: true, check: true, replay: true }],
    ["save_boards", { app, boards: [{ key: "b", title: "B", mode: "best" }], check: true }],
    ["simulate", { app: test, days: 2, players: kinds }],
  ] as const) {
    const answer = await eve.use(name, input);
    expect(answer.isError, `${name} ${answer.text}`).toBe(false);
    answers.push(answer.text);
  }
  expect(answers.join()).not.toMatch(/zyxmarkname/i);
});

it("sets up streaks, points and goals, makes a test app and a webhook, and never shows a secret or a player", async () => {
  const dan = new Agent("Dan's agent");
  await dan.ask(new Person("dan@scoreroost.test"));
  const app = (await dan.use("create_app", { name: "Habits" })).body.app;
  const rules = {
    app,
    streaks: [days],
    currencies: [{ key: "coins", title: "Coins" }],
    goals: [{ key: "first", title: "First one", steps: [{ on: "solved", count: 1 }], gives: [{ currency: "coins", amount: 5 }], ends: "2040-01-01T00:00:00Z" }],
    guest_days: 30,
  };
  const checked = await dan.use("save_setup", { ...rules, check: true });
  expect(checked.body).toMatchObject({ saved: false, streaks: [{ key: "days", reads: expect.stringContaining("`solved`") }], guest_days: { result: "changed" } });
  expect(checked.body.goals[0].reads).toContain("2040-01-01");
  expect((await dan.use("get_setup", { app })).body).toMatchObject({ streaks: [], currencies: [], goals: [] });
  // All or none: a goal that pays a currency which does not exist stops the streak too.
  expect(await dan.use("save_setup", { app, streaks: [days], goals: rules.goals })).toMatchObject({ isError: true, body: { error: "unknown_currency", goal: "first", message: REASONS.unknown_currency } });
  expect((await dan.use("save_setup", rules)).body.saved).toBe(true);
  expect((await dan.use("get_setup", { app })).body).toMatchObject({ app, streaks: [{ key: "days", every: "day" }], currencies: [{ key: "coins" }], goals: [{ key: "first" }], guest_days: 30 });

  const status = async () => (await dan.use("get_status", { app })).body;
  // An app with rules and no board is set up too.
  expect(await status()).toMatchObject({ streaks: ["days"], currencies: ["coins"], goals: ["first"], next: expect.stringContaining("add_key") });

  const test = (await dan.use("create_test_app", { app })).body;
  expect(test).toMatchObject({ name: "Habits (test)", test_of: app });
  // Both parts of the answer name the test app, and never the live one as `app`.
  const { content } = await dan.client!.callTool({ name: "create_test_app", arguments: { app } });
  expect((content as { text: string }[]).map(({ text }) => JSON.parse(text).app)).toEqual([test.app, test.app]);
  expect(await status()).toMatchObject({ app, test_app: test.app });
  expect((await dan.use("create_test_app", { app: test.app })).body).toMatchObject({ error: "bad_request", message: expect.stringContaining("live app") });
  expect((await dan.use("get_status", { app: test.app })).body).toMatchObject({ test_of: app, streaks: ["days"], goals: ["first"] });
  expect((await dan.use("get_status", { app: test.app })).body).not.toHaveProperty("test_app");

  const hook = { app, url: "https://game.example/in/PATH-secret", events: ["goal.done"] };
  expect(await dan.use("save_webhook", { ...hook, url: "http://game.example/hook" })).toMatchObject({ isError: true, body: { error: "bad_webhook_url" } });
  const saved = await dan.use("save_webhook", hook);
  expect(saved.body).toMatchObject({ saved: true, url: "https://game.example/…", events: ["goal.done"], off: false, secret: expect.stringContaining("/v1/webhooks") });
  // The id of a webhook of one app, named in another.
  expect((await dan.use("save_webhook", { ...hook, app: test.app, id: saved.body.id })).body.error).toBe("no_webhook");

  const { key, prefix, hash } = newKey();
  await dan.use("add_key", { app, name: "server", prefix, hash });
  const sent = await v1(key, "POST", "/events", { player: "MARK-player", occurred_at: new Date().toISOString(), actions: [{ name: "solved" }] }, { "Idempotency-Key": "MARK-key" });
  expect(await sent.json()).toMatchObject({ streaks: [{ run: 1 }] });
  const { webhooks } = await (await v1(key, "GET", "/webhooks")).json<{ webhooks: { secret: string }[] }>();
  expect(webhooks[0]!.secret).toMatch(/^sr_wh_/);
  const after = await status();
  expect(after).toMatchObject({ next: expect.stringContaining("All set"), webhooks: [{ id: saved.body.id, url: "https://game.example/…" }], last_messages: [{ webhook: saved.body.id, type: "goal.done" }] });
  const answers = [saved.text, JSON.stringify(after), (await dan.use("get_setup", { app })).text, (await dan.use("list_events", { app })).text];
  for (const secret of ["sr_wh_", "PATH-secret", "MARK", webhooks[0]!.secret, "@"]) expect(answers.join(), secret).not.toContain(secret);
  expect((await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND what = 'webhook.save'").bind(app).all()).results).toHaveLength(1);
});

it("refuses a whole key wherever an agent puts it, and never repeats it", async () => {
  const { app } = (await ann.use("create_app", { name: "Marked" })).body;
  const { key, prefix, hash } = newKey();
  for (const input of [{ name: key, prefix, hash }, { name: "x", prefix: key, hash }, { name: "x", prefix, hash: key }, { name: `use ${key} please`, prefix, hash }]) {
    const { isError, text } = await ann.use("add_key", { app, ...input });
    expect(isError).toBe(true);
    expect(text).not.toContain(key.slice(12));
    expect(text).toMatch(/never use/i);
  }
  expect((await v1(key, "GET", "/boards")).status).toBe(401);
});

it("makes, shows and stops a public key", async () => {
  const { app } = (await ann.use("create_app", { name: "Marked" })).body;
  const asked = { app, name: "website", origins: ["https://game.example"] };
  const { body: made } = await ann.use("add_public_key", asked);
  expect(made).toMatchObject({ added: true, key: expect.stringMatching(/^sr_pk_[A-Za-z0-9_-]{32}$/), name: "website", origins: asked.origins });
  expect((await ann.use("add_public_key", asked)).body.key).toBe(made.key); // Sent again after a lost answer.
  for (const origin of ["https://game.example/", "http://game.example", "*"]) expect((await ann.use("add_public_key", { ...asked, origins: [origin] })).isError, origin).toBe(true);
  const shown = async () => (await ann.use("get_status", { app })).body.public_keys;
  expect(await shown()).toEqual([{ key: made.key, name: "website", origins: asked.origins, created: expect.any(String) }]);
  expect((await worker(`${SITE}/v1/public/${made.key}/boards/none/top`)).status).toBe(404);
  // The key of another person's app, named in an app of one's own.
  const bobs = (await bob.use("create_app", { name: "Keys" })).body.app;
  expect((await bob.use("revoke_public_key", { app: bobs, key: made.key })).body.error).toBe("no_public_key");
  expect((await ann.use("revoke_public_key", { app, key: made.key })).body).toEqual({ revoked: true, key: made.key });
  expect(await shown()).toEqual([]);
  forgetKeys();
  expect((await worker(`${SITE}/v1/public/${made.key}/boards/none/top`)).status).toBe(401);
  await env.DB.batch(["public_key WHERE app", "app WHERE id"].map((row) => env.DB.prepare(`DELETE FROM ${row} = ?`).bind(bobs)));
});

it("lets an agent do no more than its person may", async () => {
  const app = (await bob.use("create_app", { name: "Roles" })).body.app;
  const { workspace, user } = (await env.DB.prepare("SELECT workspace, user FROM member WHERE user = (SELECT id FROM user WHERE email = 'bob@scoreroost.test')").first<{ workspace: string; user: string }>())!;
  const { prefix, hash } = newKey();
  const as = async (role: Role, name: string, input: object) => {
    const request = new Request(MCP, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } }) });
    const res = await mcpHandler.fetch(request, { authInfo: { token: "", clientId: "test", scopes: [], extra: { user, workspace, role, state: "active", via: "test", write: true } } });
    const { result } = JSON.parse(/^data: (.*)$/m.exec(await res.text())![1]!) as { result: { content: { text: string }[] } };
    return JSON.parse(result.content[0]!.text).error as string | undefined;
  };
  const all = async (role: Role) => [
    await as(role, "create_app", { name: "More" }),
    await as(role, "add_key", { app, name: "server", prefix, hash }),
    await as(role, "revoke_key", { app, name: "server", prefix }),
    await as(role, "add_public_key", { app, name: "website", origins: [] }),
    await as(role, "revoke_public_key", { app, key: `sr_pk_${"A".repeat(32)}` }),
    await as(role, "save_boards", { app, boards: [daily] }),
    await as(role, "create_test_app", { app: "A".repeat(16) }),
    await as(role, "save_webhook", { app, url: "http://game.example", events: ["level.up"] }),
    await as(role, "save_setup", { app, guest_days: 30, check: true }),
    await as(role, "save_setup", { app, streaks: [days], check: true }),
    await as(role, "save_setup", { app, rules: [farm], check: true }),
    await as(role, "save_setup", { app, studio_from: [], check: true }),
    await as(role, "simulate", { app, days: 1, players: kinds }),
  ];
  expect(await all("viewer")).toEqual(Array(13).fill("not_allowed"));
  expect(await as("viewer", "get_status", { app })).toBe(undefined);
  // A member changes rules. Keys, apps, webhooks and the days of a guest are for an owner or an admin.
  // So are a rule that reaches another app, and `studio_from`.
  expect(await all("member")).toEqual([...Array(5).fill("not_allowed"), undefined, "not_allowed", "not_allowed", "not_allowed", undefined, "not_allowed", "not_allowed", "not_a_test_app"]);
  // A text for players that an agent adds or changes is off until a person looked at it. One that stays the same stays on.
  const own = { key: "hello", on: "server", title: "Hello", text: "Welcome back." };
  const texts = async () => ((await appObject(env, { id: app, jurisdiction: "eu" }).setup()) as unknown as { messages: { templates: { off: boolean; text: string }[] } }).messages.templates.map(({ off, text }) => [off, text]);
  expect(await as("member", "save_setup", { app, messages: { templates: [own] }, check: true })).toBe("not_allowed");
  expect(await as("admin", "save_setup", { app, messages: { templates: [own] } })).toBe(undefined);
  expect(await texts()).toEqual([[true, own.text]]);
  await appObject(env, { id: app, jurisdiction: "eu" }).saveSetup(setup.parse({ messages: { templates: [own] } }) as never, room(1e9));
  await as("admin", "save_setup", { app, messages: { inbox_days: 9, templates: [own] } });
  expect(await texts()).toEqual([[false, own.text]]);
  await as("admin", "save_setup", { app, messages: { templates: [{ ...own, text: "New" }] } });
  expect(await texts()).toEqual([[true, "New"]]);
  // Player names, and a board that the game sends to, open the app to the world: a member changes neither, and saves what stays.
  const open = { key: "open", title: "Open", mode: "best", most: 100, run_code: true, least_seconds: 5, unchecked: true };
  expect(await as("member", "save_setup", { app, names: false, check: true })).toBe(undefined);
  expect(await as("member", "save_boards", { app, boards: [{ ...daily, unchecked: false }] })).toBe(undefined);
  expect(await as("member", "save_setup", { app, names: true, check: true })).toBe("not_allowed");
  expect(await as("member", "save_setup", { app, boards: [open], check: true })).toBe("not_allowed");
  expect(await as("member", "save_boards", { app, boards: [open], check: true })).toBe("not_allowed");
  expect(await as("admin", "save_setup", { app, names: true, boards: [open] })).toBe(undefined);
  expect(await as("member", "save_setup", { app, names: true, boards: [open] })).toBe(undefined);
  expect(await as("member", "save_boards", { app, boards: [open] })).toBe(undefined);
  expect(await as("member", "save_boards", { app, boards: [{ ...open, unchecked: undefined }] })).toBe(undefined);
  expect(await as("member", "save_boards", { app, boards: [{ ...open, unchecked: false }] })).toBe("not_allowed");
  // Anybody with the public key can write to such a board, so a member opens it again for nobody and loosens no limit.
  expect(await as("member", "save_boards", { app, boards: [{ ...open, most: 1000 }] })).toBe("not_allowed");
  expect(await as("admin", "save_boards", { app, boards: [{ ...open, archived: true }] })).toBe(undefined);
  expect(await as("member", "save_boards", { app, boards: [{ ...open, archived: false }] })).toBe("not_allowed");
  expect(await as("member", "save_setup", { app, boards: [{ ...open, archived: false }] })).toBe("not_allowed");
  expect(await as("member", "save_setup", { app, names: false })).toBe("not_allowed");
  // Nor does a member say how many old periods stay: fewer delete results for good. Both tools tell the agent, and so does the answer to its check.
  for (const [tool, more] of [["save_boards", {}], ["save_setup", { check: true }]] as const) expect(await as("member", tool, { app, boards: [{ ...daily, keep_periods: 30 }], ...more })).toBe("not_allowed");
  expect(await as("admin", "save_boards", { app, boards: [{ ...daily, keep_periods: 30 }] })).toBe(undefined);
  expect(await as("member", "save_boards", { app, boards: [daily] })).toBe(undefined);
  expect(await as("member", "save_boards", { app, boards: [{ ...daily, keep_periods: null }] })).toBe("not_allowed");
  const { tools } = await bob.client!.listTools();
  for (const name of ["save_boards", "save_setup"]) expect(tools.find((tool) => tool.name === name)!.description).toContain("deletes the results of older periods for good");
  // A total for all players opens to anybody only by an owner or an admin. Its number is in the stats, and no tool sets it.
  const total = { key: "dragons", title: "Dragons slain", for: "everyone" };
  expect((await bob.use("get_stats", { app })).body).not.toHaveProperty("totals");
  expect(await as("member", "save_setup", { app, counters: [{ ...total, public: true }], check: true })).toBe("not_allowed");
  expect(await as("admin", "save_setup", { app, counters: [{ ...total, public: true }] })).toBe(undefined);
  expect(await as("member", "save_setup", { app, counters: [total] })).toBe(undefined);
  expect((await bob.use("get_stats", { app })).body.totals).toEqual([{ counter: "dragons", title: "Dragons slain", value: 0, next_at: null, public: true }]);
  expect((await bob.use("get_stats", { app, source: "ios" })).body).toMatchObject({ source: "ios" });
  expect((await bob.use("get_stats", { app, source: "ios" })).body).not.toHaveProperty("totals"); // They are of all platforms.
  expect((await bob.use("get_setup", { app })).body).toMatchObject({ names: { from: "server" }, boards: [{ key: "daily", unchecked: false }, { key: "open", unchecked: true }] });
  // An admin passes that gate. The other app that this rule names does not exist.
  expect(await as("admin", "save_setup", { app, rules: [farm], check: true })).toBe("unknown_app");
  // A whole setup turns off what it leaves out. A member may do that, but not when it cuts the tie to another app: they could not make it again.
  const other = (await bob.use("create_app", { name: "Other" })).body.app;
  expect(await as("member", "save_setup", { app, complete: true, check: true })).toBe(undefined);
  expect(await as("admin", "save_setup", { app, studio_from: [other] })).toBe("ask_the_person");
  expect(await as("admin", "save_setup", { app, studio_from: [other], person_agreed: ["studio"] })).toBe(undefined);
  expect(await as("member", "save_setup", { app, complete: true, check: true })).toBe("not_allowed");
  expect(await as("member", "save_setup", { app, streaks: [days], check: true })).toBe(undefined);
  expect(await as("admin", "save_setup", { app, complete: true, check: true })).toBe(undefined);
  await env.DB.prepare("DELETE FROM app WHERE id = ?").bind(other).run();
  // The real gate reads the role on each call.
  const role = (name: Role) => env.DB.prepare("UPDATE member SET role = ? WHERE user = ?").bind(name, user).run();
  await role("viewer");
  expect((await bob.use("create_app", { name: "More" })).body.error).toBe("not_allowed");
  await role("owner");
});

it("names the studio and the app of each answer about one, and writes one line for each call without what was sent", async () => {
  const app = ((await ann.use("get_status")).body.apps as { app: string; name: string }[]).find(({ name }) => name === "Puzzle")!.app;
  const lines = vi.spyOn(console, "log").mockImplementation(() => {});
  /** What the answer says about the app, after what was asked for. */
  const about = async (name: string, input: Record<string, unknown>) => {
    const { content } = await ann.client!.callTool({ name, arguments: input });
    const second = (content as { text: string }[])[1];
    return second && JSON.parse(second.text);
  };
  const named = { studio: "My studio", app, name: "Puzzle" };
  expect(await about("read_board", { app, board: "daily" })).toEqual(named);
  expect(await about("list_events", { app })).toEqual(named);
  expect(await about("get_limits", { app })).toEqual(named);
  expect(await about("read_board", { app, board: "nowhere" })).toEqual(named);
  expect(await about("get_status", { app: "A".repeat(16) })).toBeUndefined();
  expect(await about("create_app", { name: `sr_sk_${"SeCrEt".repeat(5)}` })).toBeUndefined(); // Refused before it ran.
  const said = lines.mock.calls.map(([line]) => JSON.parse(String(line))).filter(({ event }) => event === "tool_call");
  const line = (tool: string, result: string, of?: string) => ({ event: "tool_call", tool, ...(of && { app: of }), connection: expect.any(String), result, request: expect.any(String) });
  expect(said).toEqual([
    line("read_board", "ok", app),
    line("list_events", "ok", app),
    line("get_limits", "ok", app),
    line("read_board", "unknown_board", app),
    line("get_status", "no_app"),
    line("create_app", "key_in_chat"),
  ]);
  expect(new Set(said.map(({ request }) => request)).size).toBe(said.length);
  expect(JSON.stringify(lines.mock.calls)).not.toMatch(/daily|nowhere|SeCrEt|AAAAAAAA|Puzzle/);
  lines.mockRestore();
});

it("answers a broken call without its cause", async () => {
  expect((await ann.use("read_board", { app: "../../etc", board: "b" })).isError).toBe(true);
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  await env.DB.exec("ALTER TABLE api_key RENAME TO away");
  const { app } = (await ann.use("get_status")).body.apps[0];
  const lines = vi.spyOn(console, "log").mockImplementation(() => {});
  const { body } = await ann.use("get_status", { app });
  const line = JSON.parse(String(lines.mock.calls.at(-1)));
  lines.mockRestore();
  await env.DB.exec("ALTER TABLE away RENAME TO api_key");
  expect(body).toEqual({ error: "internal", message: REASONS.internal });
  expect(line).toMatchObject({ event: "tool_call", app, result: "internal" });
  expect(said.mock.calls.map(([text]) => JSON.parse(String(text)))).toContainEqual(expect.objectContaining({ event: "tool_failed", tool: "get_status", app, request: line.request })); // The same id leads from one line to the other.
  said.mockRestore();
  const token = ann.store.tokens.access_token;
  expect((await call(token, "tools/call", { name: "guide", arguments: { topic: "x".repeat(SETUP_BYTES) } })).status).toBe(413);
  // Many calls in one request would count as one.
  const batch = await worker(MCP, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` },
    body: JSON.stringify([1, 2].map((id) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "get_status", arguments: {} } }))),
  });
  expect([batch.status, await batch.text()]).toEqual([400, expect.stringContaining("one call in each request")]);
});

it("slows down an agent that loops, and only that one", async () => {
  const cat = new Agent("loop");
  await cat.ask(new Person("cat@scoreroost.test"));
  const limit = countingLimit("LIMIT_MCP");
  const answers: number[] = [];
  for (let i = 0; i < 3; i++) answers.push((await call(cat.store.tokens.access_token)).status);
  expect(answers).toEqual([200, 200, 429]);
  expect((await call(bob.store.tokens.access_token)).status).toBe(200);
  limit.mockRestore();
});

it("saves counters, rules and leagues, tries them on real events, and answers counts only", async () => {
  const fay = new Agent("Fay's agent");
  await fay.ask(new Person("fay@scoreroost.test"));
  const app = (await fay.use("create_app", { name: "Rules" })).body.app;
  const { key, prefix, hash } = newKey();
  await fay.use("add_key", { app, name: "server", prefix, hash });
  const sent = {
    app,
    counters: [{ key: "energy", title: "Energy", start: 5, most: 5 }],
    rules: [{ key: "spend", title: "A level costs energy", on: "level_started", when: ["counter.energy", ">", 0], do: [{ add: "energy", amount: -1 }] }],
    leagues: [{ key: "weekly", title: "Weekly", on: "level_started", tiers: ["One", "Two"] }],
  };
  const checked = await fay.use("save_setup", { ...sent, check: true });
  expect(checked.body).toMatchObject({ saved: false, counters: [{ key: "energy", reads: expect.stringContaining("starts at 5") }], rules: [{ key: "spend", reads: expect.stringContaining("level_started") }], leagues: [{ key: "weekly" }] });
  // The model is told what to fill in, and what a condition looks like.
  const client = await fay.connect();
  const { tools } = await client.listTools();
  const save = tools.find(({ name }) => name === "save_setup")!;
  // Both tools that save boards say what a left-out setting does. An agent that expects the default would leave a board public.
  for (const { name, description } of tools) if (name === "save_boards" || name === "save_setup") for (const setting of LIVE) expect(description, name).toContain(`\`${setting}\``);
  await client.close();
  expect(Object.keys(save.inputSchema.properties!).sort()).toEqual(["app", "boards", "check", "check_config", "checks", "complete", "config", "counters", "crashes", "creations", "currencies", "daily_draw_size", "experiments", "feedback", "feedback_days", "friends", "game_versions", "goals", "groups", "guest_days", "invite_links", "invites", "item_use", "items", "ladders", "languages", "leagues", "ledger_days", "log_days", "messages", "module_rooms", "names", "near_agreed", "online", "person_agreed", "player_cards", "privacy_url", "products", "purchases", "quiet_days", "recent_players", "replay", "rooms", "rules", "saves", "segments", "show_platforms", "sign_in", "streaks", "studio_from", "teams", "tournaments", "unique_visitors"]);
  expect(JSON.stringify(save.inputSchema.properties!.rules)).toContain('"title":"condition"');
  for (const word of ["`check: true`", "`turned_off`", "Show both to the person"]) expect(save.description).toContain(word);
  expect((await fay.use("save_setup", { app, rules: [{ ...sent.rules[0], when: ["counter.energy", "~", 0] }] })).isError).toBe(true);
  expect((await fay.use("save_setup", sent)).body.saved).toBe(true);
  expect((await fay.use("get_status", { app })).body).toMatchObject({ counters: ["energy"], rules: ["spend"], leagues: ["weekly"] });

  await v1(key, "POST", "/events", { player: "MARK-player", occurred_at: new Date().toISOString(), actions: [{ name: "level_started" }] }, { "Idempotency-Key": "MARK-key" });
  // The whole setup is nothing: all three are turned off, and nothing is saved.
  const tried = await fay.use("save_setup", { app, complete: true, check: true, replay: true });
  expect(tried.body).toMatchObject({
    saved: false,
    turned_off: [{ kind: "counter", key: "energy" }, { kind: "rule", key: "spend" }, { kind: "league", key: "weekly" }],
    replay: { events: 1, players: 1, now: { rules: [{ rule: "spend", times: 1, players: 1 }] }, then: { rules: [] } },
  });
  expect(tried.text).not.toContain("MARK");
  expect((await fay.use("get_setup", { app })).body).toMatchObject({ rules: [{ key: "spend", off: false }] });
  expect((await fay.use("save_setup", { app, replay: true })).body).toMatchObject({ error: "bad_request", message: expect.stringContaining("check") });

  const played = { days: 3, players: kinds };
  expect((await fay.use("simulate", { app, ...played })).body.error).toBe("not_a_test_app");
  const test = (await fay.use("create_test_app", { app })).body.app;
  const simulated = await fay.use("simulate", { app: test, ...played });
  // A draft in place of what is saved, held to the form of save_setup.
  expect((await fay.use("simulate", { app: test, ...played, setup: { currencies: [{ key: "gems", title: "Gems" }] } })).isError).toBe(false);
  expect((await fay.use("simulate", { app: test, ...played, setup: { currencies: [{ key: "gems" }], wrong: 1 } })).body).toMatchObject({ error: "bad_request", issues: expect.arrayContaining([expect.objectContaining({ field: "setup.currencies.0.title" })]) });
  expect(simulated.body).toMatchObject({ players: [{ name: "daily", days: [{ day: 1 }, { day: 2 }, { day: 3 }] }], warnings: [] });
  expect(simulated.text).not.toContain("MARK");
  expect((await fay.use("simulate", { app: test, days: 90, players: [{ name: "a", plays: 100, actions: [{ name: "go", times: 144 }] }] })).body.error).toBe("too_many_events");
});

describe("the guide", () => {
  it("has code for counters, rules, leagues, the simulator and the workflow that works as written", async () => {
    const gus = new Agent("Gus's agent");
    await gus.ask(new Person("gus@scoreroost.test"));
    const app = (await gus.use("create_app", { name: "Mechanics" })).body.app;
    const save = async (input: object) => expect((await gus.use("save_setup", { app, ...input })).body).toMatchObject({ saved: true });
    const [energy, draw, onTrial, afterTrial] = blocks("rules", "json").map((code) => JSON.parse(code));
    for (const setup of [energy, draw, onTrial, JSON.parse(blocks("leagues", "json")[0]!)]) await save(setup);
    const live = newKey();
    await gus.use("add_key", { app, name: "server", prefix: live.prefix, hash: live.hash });
    const pk = (await gus.use("add_public_key", { app, name: "website", origins: ["https://game.example"] })).body.key;
    const testApp = (await gus.use("create_test_app", { app })).body.app;
    const trial = newKey();
    await gus.use("add_key", { app: testApp, name: "test", prefix: trial.prefix, hash: trial.hash });
    const { run, said } = runner({ SCOREROOST_KEY: live.key, SCOREROOST_TEST_KEY: trial.key }, pk);
    const user = { id: "u1" };
    const one = () => ({ id: crypto.randomUUID() });

    // Energy for 5 levels, and no sixth.
    const [level, lucky, trials] = blocks("rules", "js");
    const started = [];
    for (let i = 0; i < 6; i++) started.push(await run(level!, { user, attempt: one() }, "mayStart"));
    expect(started).toEqual([true, true, true, true, true, false]);

    // 9 lost draws by a player who is new, and then the sure win. No luck in this test.
    const unlucky = { Math: { random: () => 1 } };
    const drawn = [];
    for (let i = 0; i < 11; i++) drawn.push(await run(lucky!, { user: { id: "u2" }, draw: one(), ...unlucky }, "won"));
    expect(drawn).toEqual([...Array(9).fill(false), true, false]);

    for (let i = 0; i < 5; i++) await v1(live.key, "POST", "/events", { player: "u3", occurred_at: new Date().toISOString(), actions: [{ name: "match_won" }] }, { "Idempotency-Key": `win-${i}` });
    expect(await run(trials!, {}, "trials")).toMatchObject([{ rule: "fifth-win", times: 1 }]);
    await save(afterTrial);
    expect((await gus.use("get_setup", { app })).body.rules.find((rule: any) => rule.key === "fifth-win")).toMatchObject({ trial: false });

    // The sword costs 100 coins: with 60 there is none, and with 100 it is bought.
    await save(JSON.parse(blocks("rules", "json")[4]!));
    const buy = blocks("rules", "js")[3]!;
    const give = (amount: number, key: string) => v1(live.key, "POST", "/players/u3/points", { currency: "coins", amount, reason: "gift" }, { "Idempotency-Key": key });
    await give(60, "gift-1");
    expect(await run(buy, { user: { id: "u3" }, order: one() }, "bought")).toBe(false);
    await give(40, "gift-2");
    expect(await run(buy, { user: { id: "u3" }, order: one() }, "bought")).toBe(true);
    expect((await (await v1(live.key, "GET", "/players/u3/progress")).json<any>()).currencies).toMatchObject([{ currency: "coins", balance: 0 }]);

    const [won, group, page] = blocks("leagues", "js");
    await run(won!, { user, match: one() });
    expect(said[0]).toMatchObject({ leagues: [{ league: "weekly", tier: 1, name: "Bronze" }] });
    expect(await run(group!, { user }, "group")).toMatchObject({ name: "Bronze", place: expect.any(Number), list: expect.any(Array) });
    const { token } = await (await v1(live.key, "POST", "/player-tokens", { player: "u1" })).json<{ token: string }>();
    expect((await run(page!, { token }, "own")).list).toContainEqual(expect.objectContaining({ me: true }));

    const tried = await run(blocks("simulator", "js")[0]!, {}, "tried");
    expect(tried.players.map(({ days }: any) => days.length)).toEqual([30, 30]);
    expect(tried.warnings.length).toBeGreaterThan(0);

    // The file of the repo, made as the guide makes it, then checked and saved as its workflow does.
    const [workflow] = blocks("setup_file", "yaml");
    const file = { $schema: `${SITE}/scoreroost.schema.json`, complete: true, ...(await (await v1(live.key, "GET", "/setup")).json<object>()) };
    expect(workflow).toContain("jq '. + {check: true, replay: true}' scoreroost.json");
    expect(workflow!.match(/curl .*/g)).toEqual(Array(2).fill(`curl --fail-with-body -sS ${SITE}/v1/setup \\`));
    const check = await v1(trial.key, "POST", "/setup", { ...file, check: true, replay: true });
    expect([check.status, await check.json()]).toEqual([200, expect.objectContaining({ saved: false, turned_off: [] })]);
    for (const key of [trial.key, live.key]) expect((await v1(key, "POST", "/setup", file)).status).toBe(200);
    // A refused file answers with an error status, which is what stops the step.
    expect((await v1(trial.key, "POST", "/setup", { ...file, goals: [{ key: "a", title: "a", steps: [{ on: "go", count: 1 }], after: ["nope"] }] })).status).toBe(422);
  });

  it("has code for one player in two games that works as written", async () => {
    const hal = new Agent("Hal's agent");
    await hal.ask(new Person("hal@scoreroost.test"));
    const made = async (name: string) => {
      const app = (await hal.use("create_app", { name })).body.app as string;
      const key = newKey();
      await hal.use("add_key", { app, name: "server", prefix: key.prefix, hash: key.hash });
      return { app, key: key.key };
    };
    const [puzzle, garden] = [await made("Puzzle"), await made("Farm")];
    const [receives, sends] = blocks("studio", "json").map((code) => JSON.parse(code.replace("PUZZLE_APP_ID", puzzle.app).replace("FARM_APP_ID", garden.app)));
    for (const [app, setup] of [[garden.app, receives], [puzzle.app, sends]] as const) expect((await hal.use("save_setup", { app, ...setup, person_agreed: ["studio"] })).body).toMatchObject({ saved: true });
    let events = 0;
    const act = (key: string, name: string) => v1(key, "POST", "/events", { player: "u1", occurred_at: new Date().toISOString(), actions: [{ name }] }, { "Idempotency-Key": `studio-${++events}` });
    for (const { key } of [puzzle, garden]) await act(key, "hello");

    const [yes, remove] = blocks("studio", "js");
    const { run, said } = runner({ PUZZLE_KEY: puzzle.key, FARM_KEY: garden.key });
    const user = { id: "u1" };
    await run(yes!, { user });
    expect(said).toEqual([{ studio: true }, { studio: true }]);
    expect((await act(puzzle.key, "puzzle_done")).status).toBe(200);
    const row = (await env.DB.prepare("SELECT * FROM app WHERE id = ?").bind(puzzle.app).first<App>())!;
    await runDurableObjectAlarm(appObject(env, row));
    await vi.waitFor(async () => expect(await (await v1(garden.key, "GET", "/players/u1/progress")).json()).toMatchObject({ currencies: [{ currency: "water", balance: 5 }] }));

    // In the first game u1 joined a sign-in, and in the second that sign-in is a player of its own. The code finds both.
    const other = `pl_${"b".repeat(32)}`;
    const second = (await env.DB.prepare("SELECT * FROM app WHERE id = ?").bind(garden.app).first<App>())!;
    await runInDurableObject(appObject(env, row), ({ store }) => void store.change(store.now(), () => store.all("INSERT INTO joined_sign_in (id, player, provider, added) SELECT ?, number, 'google', 1 FROM player WHERE external_id = 'u1'", other)));
    await runInDurableObject(appObject(env, second), ({ store }) => void store.change(store.now(), () => store.all("UPDATE player SET external_id = ? WHERE external_id = 'u1'", other)));
    await run(remove!, { user });
    expect(said).toMatchObject([{ deleted: true, studio: true, sign_ins: [other] }, { deleted: false }, { deleted: false }, { deleted: true, studio: true }]);
    expect(await runInDurableObject(appObject(env, row), ({ store }) => store.all("SELECT 1 FROM player"))).toEqual([]);
    expect(await runInDurableObject(appObject(env, second), ({ store }) => store.all("SELECT 1 FROM player"))).toEqual([]);
  });

  it("has code for a profile with a passkey that works as written", async () => {
    const ivy = new Agent("Ivy's agent");
    await ivy.ask(new Person("ivy@scoreroost.test"));
    const app = (await ivy.use("create_app", { name: "Profiles" })).body.app as string;
    await ivy.use("save_boards", { app, boards: [{ key: "high-score", title: "High score", mode: "best" }] });
    const live = newKey();
    await ivy.use("add_key", { app, name: "server", prefix: live.prefix, hash: live.hash });
    const event = (player: string, score: number) => v1(live.key, "POST", "/events", { player, guest: true, occurred_at: new Date().toISOString(), scores: [{ board: "high-score", score }] }, { "Idempotency-Key": player });
    const [askKeep, create, save, askSignIn, get, check, merge, remove] = blocks("profiles", "js");
    const { run, said } = runner({ SCOREROOST_KEY: live.key });
    // The page's part, with a passkey of software in the place of the browser's.
    const device = authenticator();
    const browser = {
      navigator: { credentials: { create: async ({ publicKey }: any) => ({ toJSON: () => device.create(publicKey) }), get: async ({ publicKey }: any) => ({ toJSON: () => device.get(publicKey) }) } },
      PublicKeyCredential: { parseCreationOptionsFromJSON: (options: unknown) => options, parseRequestOptionsFromJSON: (options: unknown) => options },
    };

    await event("guest-1", 90);
    const phone = { player: "guest-1" };
    const keep = await run(askKeep!, { session: phone }, "options");
    const made = await run(create!, { options: keep, ...browser }, "credential");
    expect(await run(save!, { session: phone, credential: made }, "saved")).toMatchObject({ passkeys: [{ id: device.id, domain: "game.example" }] });

    await event("guest-2", 40);
    const laptop = { player: "guest-2" };
    const options = await run(askSignIn!, {}, "options");
    const credential = await run(get!, { options, ...browser }, "credential");
    const checked = await run(check!, { credential }, "checked");
    expect(checked).toEqual({ player: "guest-1" });
    await run(merge!, { session: laptop, checked });
    expect([said, laptop]).toEqual([[{ duplicate: false }], { player: "guest-1" }]);
    // Both sides have a total, so the merge is refused. The player is signed in, and the guest's id is not lost.
    await ivy.use("save_boards", { app, boards: [{ key: "all-time", title: "All time", mode: "total" }] });
    for (const player of ["guest-1", "guest-3"]) {
      await v1(live.key, "POST", "/events", { player, guest: true, occurred_at: new Date().toISOString(), scores: [{ board: "all-time", score: 5 }] }, { "Idempotency-Key": `total-${player}` });
    }
    const tablet = { player: "guest-3" };
    await run(merge!, { session: tablet, checked });
    expect([said, tablet]).toEqual([[expect.objectContaining({ error: "both_have_totals" })], { player: "guest-1", guest: "guest-3" }]);

    await run(remove!, { session: phone });
    expect(said.at(-1)).toEqual({ removed: 1 });
  });

  it("has a script for a key that stores it and never prints it", async () => {
    const made = await (await fetch(`${inject("loader")}make-key`, { method: "POST", body: MAKE_KEY })).json<Made>();
    for (const how of ["file", "run"] as const) {
      const { said, key } = made[how];
      expect(key, how).toMatch(/^sr_sk_[A-Za-z0-9_-]{43}$/);
      expect(JSON.parse(said), how).toEqual({ prefix: key.slice(0, 12), hash: createHash("sha256").update(key).digest("hex") });
      expect(said, how).not.toContain(key.slice(12));
    }
    expect(made.file.key).not.toBe(made.run.key);
    // Without a repository it stores nothing, and says why.
    expect(made.none).toMatch(/^git finds no repository in this folder.* No key was stored\.$/m);
  });

  it("says after the sample that deletes to delete at the source too", () => {
    const { days } = APP_TABLES.deleted as { days: number };
    expect(guide("events", SITE)).toContain(`Delete the player in your own data too. After ${days} days, an import of an old export can bring them back.`);
  });

  it("shows only settings that work, and every reason", () => {
    const examples = GUIDE.boards.split("\n").filter((line) => line.startsWith('{"key"'));
    expect(examples.length).toBe(8);
    for (const line of examples) expect(board.safeParse(JSON.parse(line)).error, line).toBe(undefined);
    for (const code of Object.keys(REASONS)) expect(GUIDE.errors).toContain(`| \`${code}\` |`);
    for (const setting of Object.keys(board.shape).filter((name) => !["key", "title"].includes(name))) expect(GUIDE.boards, setting).toContain(`\`${setting}\``);
  });

  it("names our address, and no part of how it works inside", () => {
    const all = (Object.keys(GUIDE) as (keyof typeof GUIDE)[]).map((topic) => guide(topic, SITE)).join("\n");
    expect(all).not.toContain("{api}");
    expect(all).toContain(`${SITE}/v1/events`);
    expect(all).not.toMatch(/durable object|sqlite|\bD1\b|tally|event_key|usage_day/i);
  });

  it("has code that works as written", async () => {
    const { body: app } = await bob.use("create_app", { name: "From the guide" });
    const { key, prefix, hash } = newKey();
    await bob.use("save_boards", { app: app.app, boards: [{ key: "daily", title: "D", mode: "first", period: "day", opens_before: 10_080, closes_after: 10_080 }] });
    await bob.use("add_key", { app: app.app, name: "k", prefix, hash });
    const [send, show, remove, several] = [...guide("events", SITE).matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code!);
    // The runtime has no eval, so the test reads the calls out of the text and makes them.
    const body = { player: "u1", occurred_at: new Date().toISOString(), scores: [{ board: "daily", period: new Date().toISOString().slice(0, 10), score: 27 }] };
    for (const field of Object.keys(body)) expect(send).toContain(`${field}:`);
    expect(send).toContain(`fetch("${SITE}/v1/events"`);
    // The two responses in the guide have the fields of the real ones.
    const [said, shown] = blocks("events", "json").map((code) => JSON.parse(code));
    const fields = (one: any) => [Object.keys(one).sort(), Object.keys((one.scores ?? one.list)[0]).sort()];
    const counted = await v1(key, "POST", "/events", body, { "Idempotency-Key": "x" });
    expect(counted.status).toBe(200);
    expect(fields(said)).toEqual(fields(await counted.json()));
    const path = /\/v1(\/boards[^"]+)"/.exec(show!)![1]!.replace("2026-12-22", body.scores[0]!.period);
    expect(await (await v1(key, "GET", `${path}u1`)).json()).toMatchObject({ place: 1, of: 1, better: 0, list: [{ place: 1, score: 27, player: "u1", handle: expect.any(String) }] });
    expect(fields(shown)).toEqual(fields(await (await v1(key, "GET", `${path}u1`)).json()));
    // `guest: true` with every event: it marks a new player, and nobody who has an event already.
    for (const [player, id] of [["u1", "y"], ["g1", "z"], ["g1", "z2"]]) await v1(key, "POST", "/events", { ...body, player, guest: true }, { "Idempotency-Key": id! });
    const guests = await Promise.all(["u1", "g1"].map(async (player) => (await (await v1(key, "GET", `/players/${player}`)).json<{ guest?: boolean }>()).guest === true));
    expect(guests).toEqual([false, true]);
    await v1(key, "DELETE", `/players/g1?occurred_at=${encodeURIComponent(new Date().toISOString())}`);
    const { run } = runner({ SCOREROOST_KEY: key });
    const waiting = ["u2", "u3"].map((player) => ({ id: `queued-${player}`, player, finishedAt: new Date(), score: 9 }));
    expect(await run(several!, { waiting }, "results")).toMatchObject([{ duplicate: false }, { duplicate: false }]);
    // The next test reads this board too.
    for (const { player } of waiting) await v1(key, "DELETE", `/players/${player}?occurred_at=${encodeURIComponent(new Date().toISOString())}`);
    expect(remove).toContain("/v1/players/${encodeURIComponent(user.id)}?occurred_at=");
    expect(await (await v1(key, "DELETE", `/players/u1?occurred_at=${encodeURIComponent(new Date().toISOString())}`)).json()).toEqual({ deleted: true, receipt: expect.any(String) });
  });

  it("has code for a web page that works as written", async () => {
    const { body: app } = await bob.use("create_app", { name: "From the guide" });
    const secret = newKey();
    await bob.use("add_key", { app: app.app, name: "k2", prefix: secret.prefix, hash: secret.hash });
    expect((await bob.use("save_boards", { app: app.app, boards: [{ key: "daily", title: "D", mode: "first", period: "day", opens_before: 10_080, closes_after: 10_080, public: true }] })).body.saved).toBe(true);
    const { key } = (await bob.use("add_public_key", { app: app.app, name: "website", origins: ["https://game.example"] })).body;
    await v1(secret.key, "POST", "/events", { player: "u1", occurred_at: new Date().toISOString(), scores: [{ board: "daily", score: 27 }] }, { "Idempotency-Key": "web" });
    const [top, make, own] = [...guide("web", SITE).matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => /fetch\("([^"]+)"/.exec(code!)![1]!.replace("PUBLIC_KEY", key));
    const Origin = "https://game.example";
    expect(await (await worker(top!, { headers: { Origin } })).json()).toMatchObject({ list: [{ place: 1, handle: expect.any(String), score: 27 }] });
    const { token } = await (await v1(secret.key, "POST", make!.replace(`${SITE}/v1`, ""), { player: "u1", minutes: 60 })).json<{ token: string }>();
    expect(await (await worker(own!, { headers: { Origin, Authorization: `Bearer ${token}` } })).json()).toMatchObject({ place: 1, list: [{ me: true, score: 27 }] });
  });

  it("has code for streaks, points, goals, the test app, guests and fair play that works as written", async () => {
    const eli = new Agent("Eli's agent");
    await eli.ask(new Person("eli@scoreroost.test"));
    const app = (await eli.use("create_app", { name: "Every guide" })).body.app;
    const save = async (input: object) => expect((await eli.use("save_setup", { app, ...input })).body).toMatchObject({ saved: true });
    for (const topic of ["streaks", "points", "goals", "fair_play"] as const) await save(JSON.parse(blocks(topic, "json")[0]!));
    // The starting gift and the double points weekend, moved far ahead: on that weekend itself the points below would be double.
    for (const code of blocks("points", "json").slice(1)) await save(JSON.parse(code.replaceAll("2027-01-0", "2037-01-0")));
    await save({ boards: [{ key: "daily", title: "Daily puzzle", mode: "best", public: true }, { key: "high-score", title: "High score", mode: "best" }] });
    const live = newKey();
    await eli.use("add_key", { app, name: "server", ...{ prefix: live.prefix, hash: live.hash } });
    const testApp = (await eli.use("create_test_app", { app })).body.app;
    const trial = newKey();
    await eli.use("add_key", { app: testApp, name: "test", prefix: trial.prefix, hash: trial.hash });
    const Origin = "https://game.example";
    const pk = (await eli.use("add_public_key", { app, name: "website", origins: [Origin] })).body.key;

    const { run, said } = runner({ SCOREROOST_KEY: live.key, SCOREROOST_TEST_KEY: trial.key }, pk);
    const user = { id: "u1", utcOffset: 60 };
    const result = () => ({ id: crypto.randomUUID(), finishedAt: new Date(), score: 27 });

    const [act, readProgress, repair] = blocks("streaks", "js");
    await run(act!, { user, result: result() });
    expect(said[0]).toMatchObject({ streaks: [{ streak: "puzzle-days", run: 1, state: "done_today", freezes: 1 }], points: [{ currency: "xp", amount: 10 }], goals: [{ goal: "puzzler", level: 1 }] });
    expect(await run(readProgress!, { user }, "progress")).toMatchObject({ streaks: [{ streak: "puzzle-days", title: "Days in a row", every: "day", run: 1, best: 1, last: expect.any(String) }] });
    // The player played today, so the run of yesterday and today's day make 13.
    expect(await run(repair!, { user, repair: { id: "repair-1", run: 12 } }, "repaired")).toMatchObject({ duplicate: false, streak: "puzzle-days", run: 13, best: 13, state: "done_today" });
    // Taken back first, so that the gift has something to give.
    expect(await run(blocks("goals", "js")[1]!, { user }, "taken")).toEqual({ removed: true });
    expect(await run(blocks("goals", "js")[0]!, { user, ticket: { id: 7 } }, "gift")).toMatchObject({ given: true, level: 1 });
    expect(await run(blocks("goals", "js")[1]!, { user }, "taken")).toEqual({ removed: true });

    const order = { id: "order-1" };
    expect(await run(blocks("points", "js")[0]!, { user, order }, "spent")).toMatchObject({ error: "not_enough" });
    await v1(live.key, "POST", "/players/u1/points", { currency: "coins", amount: 50, reason: "gift" }, { "Idempotency-Key": "gift" });
    expect(await run(blocks("points", "js")[0]!, { user, order: { id: "order-2" } }, "spent")).toMatchObject({ balance: 30 });
    expect(await run(blocks("points", "js")[0]!, { user, order: { id: "order-2" } }, "spent")).toEqual({ duplicate: true });
    // A refused spend leaves its key free. A key that an event used takes no coins.
    expect(await run(blocks("points", "js")[0]!, { user, order }, "spent")).toMatchObject({ duplicate: false, balance: 10 });
    await v1(live.key, "POST", "/events", { player: "u1", occurred_at: new Date().toISOString(), actions: [{ name: "seen" }] }, { "Idempotency-Key": "shop:81" });
    await v1(live.key, "POST", "/players/u1/points", { currency: "coins", amount: 50, reason: "gift" }, { "Idempotency-Key": "gift-2" });
    expect(await run(blocks("points", "js")[0]!, { user, order: { id: "81" } }, "spent")).toEqual({ duplicate: true });
    expect((await run(readProgress!, { user }, "progress")).currencies).toContainEqual(expect.objectContaining({ currency: "coins", balance: 60 }));

    const [forward, reset] = blocks("test_app", "js");
    const before = Date.now();
    expect(Date.parse((await run(forward!, {}, "clock")).now)).toBeGreaterThanOrEqual(before + 24 * 60 * 60_000);
    await run(reset!);
    expect(said[0].error).toBe(undefined);

    const [guestEvent, merge, makeCode, useCode] = blocks("guests", "js");
    const guest = { id: "guest-1" };
    await run(guestEvent!, { guest, result: result() });
    expect(said[0]).toMatchObject({ scores: [{ board: "high-score", result: "counted" }] });
    expect((await run(merge!, { user, guest }, "merged")).error).toBe(undefined);
    // The same person on a second device is another guest. The key of the sample is the guest's, so this one is merged too.
    const second = { id: "guest-2" };
    await run(guestEvent!, { guest: second, result: result() });
    expect(await run(merge!, { user, guest: second }, "merged")).toEqual({ duplicate: false });
    const code = await run(makeCode!, { user }, "code");
    expect(await run(useCode!, { typed: code }, "player")).toBe("u1");

    // The menu of the guide leaves out what players must not see.
    const menu = (await run(blocks("looks", "js")[0]!, {}, "menu")) as { name: string; has: { title: string; icon: string }[] }[];
    expect(menu).toMatchObject([{ logo: null, banner: null }]);
    expect(menu[0]!.has.length).toBeGreaterThan(3);
    for (const one of menu[0]!.has) expect(Object.keys(one)).toEqual(["kind", "title", "description", "icon"]);

    const [start, submit, hide] = blocks("fair_play", "js");
    const code2 = await run(start!, { user }, "run");
    expect(code2).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(await run(submit!, { user, result: result(), run: code2 }, "sent")).toMatchObject({ scores: [{ board: "sprint", result: "refused", reason: "too_fast" }] });
    await run(hide!, { user });
    expect(said[0].error).toBe(undefined);
    await v1(live.key, "PUT", "/players/u1/hidden", { from: "nobody" });

    await v1(live.key, "POST", "/events", { player: "u1", occurred_at: new Date().toISOString(), scores: [{ board: "daily", score: 27 }] }, { "Idempotency-Key": "web" });
    const { token } = await (await v1(live.key, "POST", "/player-tokens", { player: "u1" })).json<{ token: string }>();
    const [, , , progress, card] = blocks("web", "js");
    expect(await run(progress!, { token }, "progress")).toMatchObject({ handle: expect.any(String), streaks: [{ streak: "puzzle-days" }], currencies: expect.any(Array), goals: expect.any(Array) });
    // A token of somebody without an event reads what is set up, with nothing reached.
    const early = (await (await v1(live.key, "POST", "/player-tokens", { player: "nobody-yet" })).json<{ token: string }>()).token;
    const nothing = await run(progress!, { token: early }, "progress");
    expect(nothing).toMatchObject({ handle: null, streaks: [{ streak: "puzzle-days", run: 0 }] });
    expect(nothing.goals.find(({ goal }: any) => goal === "puzzler")).toMatchObject({ level: 0, done: false });
    const address = await run(card!, { user }, "url");
    expect((await worker(address)).status).toBe(200);
    const frame = /src="([^"]+)"/.exec(blocks("web", "html")[0]!)![1]!.replace("PUBLIC_KEY", pk);
    const embed = await worker(frame);
    expect([embed.status, embed.headers.get("Content-Security-Policy")]).toEqual([200, expect.stringContaining(`frame-ancestors ${Origin}`)]);
    // The frame for the player's own progress, with the token that the page adds after `#` and embed.js sends.
    const mine = /src="([^"]+)"/.exec(blocks("web", "html")[1]!)![1]!.replace("PUBLIC_KEY", pk);
    const shown = await worker(mine, { headers: { Authorization: `Bearer ${token}` } });
    expect([shown.status, await shown.text()]).toEqual([200, expect.stringContaining("Your progress")]);
  });
});

it("writes the profile of an app of its own studio, by the agent and by the secret key, and replaces all the words", async () => {
  const [ann, bob] = [new Agent("Fay's agent"), new Agent("Gus's agent")]; // Two studios of their own, with room for an app.
  await ann.ask(new Person("fay@scoreroost.test"));
  await bob.ask(new Person("gus@scoreroost.test"));
  const [mine, theirs] = [(await ann.use("create_app", { name: "About me" })).body, (await bob.use("create_app", { name: "About them" })).body];
  const keyFor = async (who: Agent, app: string) => {
    const { key, prefix, hash } = newKey();
    expect((await who.use("add_key", { app, name: "p", prefix, hash })).body.added).toBe(true);
    return key;
  };
  const [key, other] = [await keyFor(ann, mine.app), await keyFor(bob, theirs.app)];
  const read = async (from: string) => ((await (await v1(from, "GET", "/profile")).json()) as any).profile;
  expect([(await ann.use("get_profile", { app: mine.app })).body, await read(other)]).toEqual([{ profile: null }, null]);

  // The example of the guide is a profile that saves.
  const words = JSON.parse(blocks("app_profile", "json")[0]!);
  const saved = (await ann.use("save_profile", { app: mine.app, ...words })).body;
  expect(saved).toMatchObject({ saved: true, profile: { ...words, platforms: [{ platform: "web", url: null }], description: null, for_children: null, screenshots: [] } });
  expect([await read(key), await read(other)]).toEqual([saved.profile, null]);

  // Another studio gets the answer of an app that does not exist, and its key only reaches its own app.
  for (const [tool, input] of [["get_profile", {}], ["save_profile", words]] as const) expect((await bob.use(tool, { app: mine.app, ...input })).body.error).toBe("no_app");
  expect((await v1(other, "PUT", "/profile", { type: "app", name: "Theirs", app: mine.app })).status).toBe(400);
  expect((await v1(other, "PUT", "/profile", { type: "app", name: "Theirs" })).status).toBe(200);
  expect([(await read(key)).name, (await read(other)).name]).toEqual(["Sky Hopper", "Theirs"]);
  // A change by a key names no person, and one by the agent does.
  const trail = async (app: string) => (await env.DB.prepare("SELECT count(*) AS n FROM trail WHERE app = ? AND what = 'profile.save'").bind(app).first<{ n: number }>())!.n;
  expect([await trail(mine.app), await trail(theirs.app)]).toEqual([1, 1]); // One by the agent, one by the secret key.

  // What is left out is empty, and a picture cannot come in this way.
  expect((await v1(key, "PUT", "/profile", { type: "game", name: "Short" })).status).toBe(200);
  expect(await read(key)).toMatchObject({ name: "Short", headline: null, categories: [], platforms: [], url: null });
  expect((await v1(key, "PUT", "/profile", { type: "game", name: "Short", screenshots: [] })).status).toBe(400);

  // A member without the right to manage may read it, and not write it.
  const { workspace, user } = (await env.DB.prepare("SELECT workspace, user FROM member WHERE user = (SELECT id FROM user WHERE email = 'fay@scoreroost.test')").first<{ workspace: string; user: string }>())!;
  const role = (is: Role) => env.DB.prepare("UPDATE member SET role = ? WHERE workspace = ? AND user = ?").bind(is, workspace, user).run();
  await role("member");
  expect([(await ann.use("save_profile", { app: mine.app, ...words })).body.error, (await ann.use("get_profile", { app: mine.app })).body.profile.name]).toEqual(["not_allowed", "Short"]);
  await role("owner");
  const test = (await ann.use("create_test_app", { app: mine.app })).body.app;
  expect([(await ann.use("get_profile", { app: test })).body.error, (await ann.use("save_profile", { app: test, ...words })).body.error]).toEqual(["test_app_profile", "test_app_profile"]);
});

describe("what an agent reads about an app", () => {
  const max = new Agent("Max's agent"); // A studio of its own, with room for two apps.
  beforeAll(async () => {
    await max.ask(new Person("max@scoreroost.test"));
  });

  it("asks a game without a server for no secret key, before and after its first score", async () => {
    const app = (await max.use("create_app", { name: "No server" })).body.app;
    const next = async () => (await max.use("get_status", { app })).body.next;
    await max.use("save_boards", { app, boards: [{ key: "open", title: "Open", mode: "best", most: 100, run_code: true, least_seconds: 1, unchecked: true }] });
    expect(await next()).toContain("add_key"); // No key of any kind yet.
    const pk = (await max.use("add_public_key", { app, name: "game", origins: [] })).body.key;
    expect(await next()).toBe("No score got in from the game yet. Read the guide `no_server`.");

    const play = async (path: string, body: object, secret?: string) =>
      (await worker(`${SITE}/v1/public/${pk}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": "round-1", ...(secret && { Authorization: `Bearer ${secret}` }) }, body: JSON.stringify(body) })).json<any>();
    const { secret } = await play("/players", {});
    const { run } = await play("/runs", { board: "open" }, secret);
    vi.setSystemTime(Date.now() + 5_000); // A round takes a moment.
    const said = await play("/events", { scores: [{ board: "open", score: 7, run }] }, secret);
    vi.useRealTimers();
    expect(said).toMatchObject({ scores: [{ result: "counted" }] });
    expect(await next()).toBe("All set. read_board shows the scores.");
  });

  it("leaves the days of each action out of a long answer of get_stats", async () => {
    const app = (await max.use("create_app", { name: "Long look" })).body.app;
    const { key, prefix, hash } = newKey();
    await max.use("add_key", { app, name: "server", prefix, hash });
    await v1(key, "POST", "/events", { player: "u_1", occurred_at: new Date().toISOString(), actions: [{ name: "solved" }] }, { "Idempotency-Key": "long-1" });
    const of = async (days: number) => (await max.use("get_stats", { app, days })).body;
    const [short, long] = [await of(90), await of(91)];
    expect([short.actions[0].by_day.length, short.note]).toEqual([90, undefined]);
    expect(long.actions).toEqual([{ action: "solved", times: 1, amount: 1 }]);
    expect([long.days.length, long.note]).toEqual([91, expect.stringContaining("by_day")]);
  });
});
