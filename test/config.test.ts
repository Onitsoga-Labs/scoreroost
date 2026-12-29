import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { dateOf } from "../worker/app-object/store";
import { type Actor, type App, createTestApp, opensUp } from "../worker/apps";
import { backUp, restoreApp } from "../worker/backup";
import { setupLine } from "../worker/changes";
import { CONFIG_LIMITS } from "../worker/numbers";
import { configItem } from "../worker/schemas";
import { Agent, Person, SITE, api, forgetKeys, liveApp, madeStudio, worker } from "./agent";
import { room } from "./room";

/* Live config: values that a game reads when it starts. */

afterEach(() => vi.restoreAllMocks());
const GAME = "https://game.example";
type Item = { key: string; value?: unknown; note?: string | null };

async function newApp(workspace: string) {
  const actor: Actor = { user: `owner of ${workspace}`, workspace, role: "owner" };
  await madeStudio(workspace);
  return { ...(await liveApp(actor, { origins: [GAME] })), actor };
}
type Made = Awaited<ReturnType<typeof newApp>>;

const v1 = async ({ secret }: Pick<Made, "secret">, method: string, body?: unknown) => {
  const res = await worker(`${SITE}/v1/setup`, { method, headers: { Authorization: `Bearer ${secret}` }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
const save = (made: Pick<Made, "secret">, config: Item[], more: object = {}) => v1(made, "POST", { config, ...more });
const set = async (made: Pick<Made, "secret">, config: Item[], more: object = {}) => expect((await save(made, config, more)).body).toMatchObject({ saved: true });
/** What is stored. */
const stored = async (made: Pick<Made, "secret">) => ((await v1(made, "GET")).body.config ?? []) as Item[];
const values = async (made: Pick<Made, "secret">) => Object.fromEntries((await stored(made)).map(({ key, value }) => [key, value]));
/** What the game reads. */
const game = async (key: string, { query = "", headers = {} }: { query?: string; headers?: Record<string, string> } = {}) => {
  const res = await worker(`${SITE}/v1/public/${key}/config${query}`, { headers: { Origin: GAME, ...headers } });
  const text = await res.text();
  return { status: res.status, cache: res.headers.get("Cache-Control"), text, body: JSON.parse(text) };
};
const deep = (levels: number): unknown => (levels ? [deep(levels - 1)] : 1);

describe("what a save does", () => {
  it("makes, changes, keeps and removes values, and says each in words", async () => {
    const made = await newApp("saves");
    expect((await v1(made, "GET")).body).not.toHaveProperty("config");
    const first = await save(made, [{ key: "double_xp", value: true, note: "Winter" }, { key: "speed", value: 1.25 }, { key: "words", value: ["a", { b: null }] }]);
    expect(first.body.config).toEqual([
      { key: "double_xp", result: "created", reads: "A new value, `true`. Anyone with a public key can read it." },
      { key: "speed", result: "created", reads: "A new value, `1.25`. Anyone with a public key can read it." },
      { key: "words", result: "created", reads: 'A new value, `["a",{"b":null}]`. Anyone with a public key can read it.' },
    ]);
    // A note that is left out stays, and null removes it.
    const next = await save(made, [{ key: "double_xp", value: false }, { key: "speed", value: 1.25 }, { key: "words", value: null }, { key: "nothing", value: null }]);
    expect(next.body.config).toMatchObject([
      { result: "changed", reads: "It changes from `true` to `false`." },
      { result: "same", reads: "It stays `1.25`." },
      { result: "removed", reads: expect.stringContaining("It was `[\"a\",{\"b\":null}]`.") },
      { result: "same", reads: "There is no value `nothing`, so nothing changes." },
    ]);
    expect(await stored(made)).toEqual([{ key: "double_xp", value: false, note: "Winter" }, { key: "speed", value: 1.25 }]);
    expect((await save(made, [{ key: "double_xp", value: false, note: null }])).body.config[0]).toMatchObject({ result: "changed", reads: "It stays `false`. Its note changes." });
    expect((await stored(made))[0]).toEqual({ key: "double_xp", value: false });
    // What was read can be sent back.
    expect((await v1(made, "POST", (await v1(made, "GET")).body)).body.config.map(({ result }: any) => result)).toEqual(["same", "same"]);
  });

  it("changes nothing when the list is left out, and with `complete` removes what a sent list leaves out", async () => {
    const made = await newApp("complete");
    await set(made, [{ key: "a", value: 1 }, { key: "b", value: 2 }]);
    for (const more of [{}, { complete: true }]) {
      const { body } = await v1(made, "POST", { guest_days: 60, ...more });
      expect(body).not.toHaveProperty("config");
      expect(await values(made)).toEqual({ a: 1, b: 2 });
    }
    const checked = await save(made, [{ key: "b", value: 2 }], { complete: true, check: true });
    expect(checked.body).toMatchObject({ saved: false, turned_off: [{ kind: "value", key: "a", reads: "The value `a` is removed. A game that reads it uses its own default." }], config: [{ key: "b", result: "same" }] });
    expect(await values(made)).toEqual({ a: 1, b: 2 });
    await set(made, [{ key: "b", value: 2 }], { complete: true });
    expect(await values(made)).toEqual({ b: 2 });
    await set(made, [], { complete: true });
    expect(await values(made)).toEqual({});
  });

  it("saves nothing with `check`, and warns when the type changes", async () => {
    const made = await newApp("check");
    await set(made, [{ key: "speed", value: 1 }]);
    const { body } = await save(made, [{ key: "speed", value: "fast" }], { check: true });
    expect(body).toMatchObject({ saved: false, config: [{ result: "changed", reads: 'It changes from `1` to `"fast"`. It was a number and is now a text. Versions of your game that are already out may not expect that.' }] });
    expect(await values(made)).toEqual({ speed: 1 });
    // A value goes in with all of the setup or not at all.
    expect((await save(made, [{ key: "speed", value: 2 }], { goals: [{ key: "g", title: "G", steps: [{ on: "go", count: 1 }], after: ["nope"] }] })).body.error).toBe("unknown_goal");
    expect(await values(made)).toEqual({ speed: 1 });
  });

  it("holds the limits at their edge", async () => {
    const made = await newApp("limits");
    const refused = async (config: Item[]) => {
      const { status, body } = await save(made, config);
      return [status, body.error];
    };
    const text = (bytes: number) => "x".repeat(bytes - 2); // Two quotes come on top.
    expect(await refused([{ key: "a", value: text(CONFIG_LIMITS.bytes + 1) }])).toEqual([400, "bad_request"]);
    expect(await refused([{ key: "a", value: "é".repeat(CONFIG_LIMITS.bytes / 2) }])).toEqual([400, "bad_request"]); // Bytes, not letters.
    expect(await refused([{ key: "a", value: deep(9) }])).toEqual([400, "bad_request"]);
    expect(await refused([{ key: "a", value: deep(5000) }])).toEqual([400, "bad_request"]);
    expect(await refused([{ key: "a b", value: 1 }])).toEqual([400, "bad_request"]);
    expect(await refused([{ key: "a", value: 1 }, { key: "a", value: 2 }])).toEqual([400, "bad_request"]);
    expect(await refused([{ key: "a", value: 1, note: "n".repeat(161) }])).toEqual([400, "bad_request"]);
    expect(await refused([{ key: "a" }])).toEqual([400, "bad_request"]);
    expect((await v1(made, "POST", '{"config":[{"key":"a","value":1e400}]}')).status).toBe(400);
    expect(await stored(made)).toEqual([]);

    await set(made, [{ key: "deep", value: deep(8) }]);
    await set(made, [], { complete: true });
    const four = ["a", "b", "c", "d"].map((key) => ({ key, value: text(CONFIG_LIMITS.bytes) }));
    await set(made, four);
    expect(await refused([{ key: "e", value: 1 }])).toEqual([422, "config_too_large"]);
    // Room that the same save makes counts.
    await set(made, [{ key: "a", value: null }, { key: "e", value: 1 }]);

    await set(made, Array.from({ length: 100 }, (_, i) => ({ key: `k${i}`, value: i })), { complete: true });
    expect(await refused([{ key: "more", value: 1 }])).toEqual([422, "config_too_large"]);
    expect(await refused(Array.from({ length: 101 }, (_, i) => ({ key: `n${i}`, value: i })))).toEqual([400, "bad_request"]);
    expect(await stored(made)).toHaveLength(100);
  });

  it("refuses the secrets that it can recognize, in a value, inside one and in a note", () => {
    const secrets = [`sr_sk_${"a".repeat(43)}`, `sr_ps_${"a".repeat(60)}`, ...["", "RSA "].map((kind) => `-----BEGIN ${kind}PRIVATE KEY-----\nabc`), `sk_live_${"a".repeat(24)}`];
    for (const secret of secrets) {
      for (const item of [{ key: "a", value: secret }, { key: "a", value: { b: [`x ${secret}`] } }, { key: "a", value: { [secret]: 1 } }, { key: "a", value: 1, note: secret }]) {
        expect(configItem.safeParse(item).success, JSON.stringify(item)).toBe(false);
      }
    }
    expect(configItem.safeParse({ key: "a", value: "sr_pk_ and sk_test_ are fine" }).success).toBe(true);
  });
});

describe("what the game reads", () => {
  it("has the values only, never a note, and may be cached for a short time", async () => {
    const made = await newApp("reads");
    expect(await game(made.key)).toMatchObject({ status: 200, body: { values: {} } });
    const other = await newApp("reads-other");
    await v1(other, "POST", '{"config":[{"key":"__proto__","value":{"__proto__":{"admin":true}},"note":"Only for us"},{"key":"speed","value":1.25}]}');
    const said = await game(other.key, { headers: { Authorization: "Bearer sr_pt_anything" } }); // It does not ask who the player is.
    expect(said).toMatchObject({ status: 200, cache: "public, max-age=10" });
    expect(said.text).toBe('{"values":{"__proto__":{"__proto__":{"admin":true}},"speed":1.25}}');
    expect(({} as any).admin).toBeUndefined();
  });

  it("refuses without a cache: a wrong key, website or query, a stopped app and too many reads", async () => {
    const made = await newApp("refuses");
    await set(made, [{ key: "a", value: 1 }]);
    expect(await game(made.key)).toMatchObject({ status: 200 });
    const refused = async (status: number, error: string, key = made.key, more = {}) => {
      const said = await game(key, more);
      expect(said, error).toMatchObject({ status, cache: "no-store", body: { error } });
    };
    await refused(401, "bad_public_key", `sr_pk_${"A".repeat(32)}`);
    await refused(403, "origin_not_allowed", made.key, { headers: { Origin: "https://other.example" } });
    await refused(400, "bad_request", made.key, { query: "?player=u_1" });
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(made.app.id).run();
    forgetKeys();
    await refused(403, "suspended");
    await env.DB.prepare("UPDATE app SET status = 'restoring' WHERE id = ?").bind(made.app.id).run();
    await refused(503, "closed_for_now");
    const busy = await newApp("busy");
    vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
    await refused(429, "slow_down", busy.key);
  });
});

describe("who may change it", () => {
  it("compares by value: what is stored may be sent back, and every real change needs the right to manage", () => {
    const saved = { config: [{ key: "a", value: { x: 1 } }, { key: "b", value: 2, note: "n" }] };
    const opens = (config: Item[], more = {}) => opensUp({ config: config as { key: string; value: unknown }[], ...more }, saved);
    for (const same of [[], [{ key: "a", value: { x: 1 } }], [{ key: "b", value: 2 }], [{ key: "b", value: 2, note: "n" }], [{ key: "a", value: { x: 1 }, note: null }], [{ key: "c", value: null }]]) expect(opens(same), JSON.stringify(same)).toBe(false);
    for (const change of [[{ key: "a", value: { x: 2 } }], [{ key: "b", value: 2, note: null }], [{ key: "b", value: 2, note: "m" }], [{ key: "b", value: null }], [{ key: "c", value: 1 }]]) expect(opens(change), JSON.stringify(change)).toBe(true);
    expect(opens(saved.config, { complete: true })).toBe(false);
    expect(opens(saved.config.slice(1), { complete: true })).toBe(true);
    expect(opensUp({ complete: true }, saved)).toBe(false);
  });

  it("holds on the pages and over MCP, and another studio finds no app", async () => {
    const [owner, guest] = [new Person("owner@scoreroost.test"), new Person("guest@scoreroost.test")];
    const [agent, other] = [new Agent("Owner's agent"), new Agent("Guest's agent")];
    await agent.ask(owner);
    await other.ask(guest);
    const page = api("/api/apps");
    const app = (await agent.use("create_app", { name: "Rights" })).body.app as string;
    const config = [{ key: "speed", value: 1, note: "Slow" }];

    // Not in the studio.
    expect((await page(guest, "POST", `/${app}/setup`, { config })).status).toBe(404);
    expect((await page(guest, "GET", `/${app}/setup`)).status).toBe(404);
    expect((await other.use("save_setup", { app, config })).body.error).toBe("no_app");

    expect((await page(owner, "POST", `/${app}/setup`, { config })).body).toMatchObject({ saved: true, config: [{ result: "created" }] });
    expect((await page(owner, "GET", `/${app}/setup`)).body.config).toEqual([{ key: "speed", value: 1, note: "Slow", for: null, changed_at: expect.stringMatching(/^\d{4}-.*Z$/) }]);
    expect((await agent.use("get_setup", { app })).body.config).toEqual(config);
    const status = await agent.use("get_status", { app });
    expect(status.body.config).toEqual(["speed"]);
    expect(JSON.stringify(status.body)).not.toContain("Slow");
    expect((await agent.use("save_setup", { app, config: [{ key: "speed", value: 2 }] })).body.config).toMatchObject([{ result: "changed" }]);

    const { workspace } = (await env.DB.prepare("SELECT workspace FROM app WHERE id = ?").bind(app).first<{ workspace: string }>())!;
    const role = (name: string) => env.DB.prepare("INSERT INTO member SELECT ?, id, ?, 0 FROM user WHERE email = ? ON CONFLICT DO UPDATE SET role = excluded.role").bind(workspace, name, guest.email).run();
    await role("member");
    expect((await page(guest, "GET", `/${app}/setup`)).body.config).toHaveLength(1);
    expect((await page(guest, "POST", `/${app}/setup`, { config: [{ key: "speed", value: 3 }] })).status).toBe(403);
    expect((await page(guest, "POST", `/${app}/setup`, { config: [{ key: "speed", value: null }] })).status).toBe(403);
    expect((await page(guest, "POST", `/${app}/setup`, { config: [{ key: "speed", value: 2, note: "Slow" }] })).body).toMatchObject({ saved: true, config: [{ result: "same" }] });
    await role("viewer");
    expect((await page(guest, "POST", `/${app}/setup`, { config: [{ key: "speed", value: 2 }] })).status).toBe(403);
    await role("admin");
    expect((await page(guest, "POST", `/${app}/setup`, { config: [{ key: "speed", value: 3 }] })).body.saved).toBe(true);

    // The trail has the key, and never the value or the note.
    const { results } = await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND what LIKE 'setup.save%' ORDER BY id").bind(app).all<{ what: string }>();
    expect(results.map(({ what }) => what)).toEqual(["setup.save +value:speed", "setup.save ~value:speed", "setup.save ~value:speed"]);
  });

  it("writes a removed value as removed", () => {
    expect(setupLine({ saved: true, turned_off: [{ kind: "value", key: "old" }], config: [{ key: "a", result: "removed" }, { key: "b", result: "same" }] })).toBe("setup.save -value:a -value:old");
  });
});

describe("copies", () => {
  const today = () => dateOf(Date.now());
  const rows = (app: App) => runInDurableObject(appObject(env, app), ({ store }) => store.all<{ key: string; value_json: string; note: string | null; changed: number }>("SELECT * FROM config ORDER BY key"));

  it("keeps the values of now on a restore, also one that was replaced or removed since, and after a try that stopped", async () => {
    const made = await newApp("restores");
    await set(made, [{ key: "gone", value: "was a secret" }, { key: "new_one", value: "was a secret" }, { key: "stays", value: 1, note: "n" }]);
    await backUp(env, Date.now());
    const file = `apps/${made.app.id}/${today()}.jsonl`;
    const good = await (await env.BACKUPS.get(file))!.text();
    expect(good).toContain('{"config":{"key":"stays","value":1,"note":"n","changed_at":"');
    await set(made, [{ key: "gone", value: null }, { key: "new_one", value: 2 }, { key: "later", value: 3 }]);
    const before = await rows(made.app);

    await env.BACKUPS.put(file, `${good}{"open_period":{"board":"nowhere","period":"2026-01-01"}}`); // It stops after the app was emptied.
    await expect(restoreApp(env, made.app, today())).rejects.toThrow("does not have");
    await env.BACKUPS.put(file, good);
    await restoreApp(env, made.app, today());
    expect(await rows(made.app)).toEqual(before); // With the time of the last change.
    // Also when the last value was removed, as long as the app has something else.
    await set(made, [], { complete: true, guest_days: 60 });
    await restoreApp(env, made.app, today());
    expect(await rows(made.app)).toEqual([]);
  });

  it("takes the values of the copy when the app has lost everything", async () => {
    const made = await newApp("lost");
    await set(made, [{ key: "a", value: { b: [1] }, note: "n" }]);
    await backUp(env, Date.now());
    const before = await rows(made.app);
    await appObject(env, made.app).wipe();
    // The game goes on meanwhile, so there can be a player again.
    expect(await appObject(env, made.app).record({ player: "u_1", key: "k", at: Date.now(), scores: [], actions: [{ name: "go", amount: 1 }] }, room(1000))).not.toHaveProperty("refused");
    await restoreApp(env, made.app, today());
    expect(await rows(made.app)).toEqual(before);
  });

  it("loads a value that today's rules would refuse", async () => {
    const made = await newApp("stricter");
    await set(made, [{ key: "a", value: 1 }]);
    const long = "x".repeat(5000);
    await appObject(env, made.app).restorePart([JSON.stringify({ config: { key: "old", value: { long }, note: "n".repeat(200), changed_at: new Date().toISOString() } })]);
    // Such a value stands now, and a restore loads it again after it emptied the app.
    await backUp(env, Date.now());
    await restoreApp(env, made.app, today());
    expect((await rows(made.app)).map(({ key, value_json }) => [key, value_json.length])).toEqual([["a", 1], ["old", 5011]]);
  });

  it("gives a new test app the values, and a reset keeps them", async () => {
    const made = await newApp("tests");
    await set(made, [{ key: "a", value: { b: [1] }, note: "n" }]);
    const test = (await createTestApp(env, made.actor, made.app)) as App;
    expect(await rows(test)).toMatchObject([{ key: "a", value_json: '{"b":[1]}', note: "n" }]);
    await appObject(env, test).resetClock(room(1e9));
    expect(await rows(test)).toHaveLength(1);
    // The two are apart from then on.
    await set(made, [{ key: "a", value: null }]);
    expect(await rows(test)).toHaveLength(1);
  });
});
