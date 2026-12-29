import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { lives } from "../worker/app-object/parts";
import { KINDS } from "../site/your-data";
import { AppObject, appObject } from "../worker/app-object";
import { line as lineOfApp } from "../worker/app-object/export";
import { type App, addKey, createApp, createTestApp } from "../worker/apps";
import { deletePerson, deleteStudio } from "../worker/deletion";
import type { Role } from "../worker/gate";
import { addPublicKey } from "../worker/public-keys";
import { ALL_CALLS, LIMITS, alwaysOf } from "../worker/reference";
import { statusOf } from "../worker/reasons";
import { CALLS } from "../worker/wire";
import { Person, SITE, api, countingLimit, saidBy, worker } from "./agent";
import { authenticator } from "./authenticator";
import type { Loaded } from "./node";
import { png } from "./picture-files";

type Mail = { to: string; subject: string; text: string };
let mails: Mail[] = [];
const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const first = <T>(query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).first<T>();

beforeEach(async () => {
  await run("DELETE FROM verification");
  mails = [];
  Object.assign(env, { EMAIL: { send: async (sent: Mail) => void mails.push(sent) } });
});
afterEach(() => vi.restoreAllMocks());

const call = api("/api");
const said = saidBy("/api");

let n = 0;
const person = async (name: string) => {
  const who = new Person(`${name}-of-copies-${++n}@scoreroost.test`, false);
  await who.signIn();
  return Object.assign(who, { id: (await first<{ id: string }>("SELECT id FROM user WHERE email = ?", who.email))!.id });
};
type Known = Awaited<ReturnType<typeof person>>;
const studio = async (owner: Person, name = "Night Owl") => (await call(owner, "POST", "/studios", { name })).body.id as string;
const put = (ws: string, who: Known, role: Role) => run("INSERT INTO member VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role", ws, who.id, role, Date.now());
const pair = async () => {
  const [ann, bob] = [await person("ann"), await person("bob")];
  const ws = await studio(ann);
  await put(ws, bob, "admin");
  return { ann, bob, ws };
};
const age = (who: Known, minutes: number) => run("UPDATE session SET createdAt = ? WHERE userId = ?", new Date(Date.now() - minutes * 60_000).toISOString(), who.id);

/** What the browser makes. */
const makeKey = (kind = "ck") => {
  const key = `sr_${kind}_${randomBytes(32).toString("base64url")}`;
  return { key, sent: { prefix: key.slice(0, 12), hash: createHash("sha256").update(key).digest("hex") } };
};
/** A copy key of a studio, made by its owner. */
const copyKey = async (ws: string, owner: Person) => {
  const { key, sent } = makeKey();
  expect(await said(owner, "POST", `/studios/${ws}/copy-keys`, sent)).toEqual([200]);
  return key;
};
const get = (key: string | null, path = "/v1/studio/export", base: string = SITE, init: RequestInit = {}) => worker(`${base}${path}`, { ...init, headers: { ...(key && { Authorization: `Bearer ${key}` }), "CF-Connecting-IP": "198.51.100.7" } });
/** The refusal of a fetch, or its status. */
const fetched = async (key: string | null, ...more: [path?: string, base?: string, init?: RequestInit]) => {
  const res = await get(key, ...more);
  const text = await res.text();
  return res.ok ? [res.status] : [res.status, JSON.parse(text).error];
};
const linesIn = (text: string) => {
  expect(text.endsWith("\n")).toBe(true);
  return text.trimEnd().split("\n").map((line) => JSON.parse(line) as Record<string, any>);
};

const NOW = () => new Date().toISOString();
/** An app with a board, two players with scores, and a passkey of the first one. The ids of players are the same in each app. */
async function game(ws: string, owner: Known, name: string, score: number) {
  const actor = { user: owner.id, workspace: ws, role: "owner" as const };
  const app = (await createApp(env.DB, actor, name))!;
  const { key, sent } = makeKey("sk");
  await addKey(env.DB, actor, app, { name: "server", ...sent });
  const send = async (method: string, path: string, body: object) => {
    const res = await worker(`${SITE}/v1${path}`, { method, body: JSON.stringify(body), headers: { Authorization: `Bearer ${key}`, "Idempotency-Key": randomBytes(8).toString("hex") } });
    const said = (await res.json()) as any;
    expect([res.status, said.error]).toEqual([200, undefined]);
    return said;
  };
  await send("POST", "/boards", { boards: [{ key: "best", title: "Best", mode: "best" }, { key: "day", title: "Day", mode: "best", period: "day" }] });
  await send("POST", "/setup", { currencies: [{ key: "coins", title: "Coins", earn: [{ on: "won", each: 5 }] }] });
  for (const [player, more] of [["p_1", 0], ["p_2", 1]] as const) {
    await send("POST", "/events", { player, occurred_at: NOW(), scores: [{ board: "best", score: score + more }, { board: "day", score: score + more }], actions: [{ name: "won" }] });
  }
  const device = authenticator({ origin: "https://game.example" });
  const { options } = await send("POST", "/players/p_1/passkey-options", { site: "https://game.example" });
  await send("POST", "/players/p_1/passkeys", { credential: device.create(options) });
  return { app, key, device, handle: options.user.id as string, actor };
}
const load = async (text: string) => (await (await fetch(inject("loader"), { method: "POST", body: text })).json()) as Loaded;

describe("the file of a studio", () => {
  it("holds every app, and the program of the docs finds every player, score and passkey in it", async () => {
    const { ann, bob, ws } = await pair();
    // A line separator is no end of a line in this file.
    await run("UPDATE workspace SET name = ? WHERE id = ?", "Night\u2028Owl", ws);
    const [one, two] = [await game(ws, ann, "One", 100), await game(ws, ann, "Two", 200)];
    const test = (await createTestApp(env, one.actor, one.app)) as App;
    await run("UPDATE app SET status = 'suspended' WHERE id = ?", two.app.id);

    const res = await bob.open(`/api/studios/${ws}/export`);
    expect([res.status, res.headers.get("Content-Type"), res.headers.get("Cache-Control")]).toEqual([200, "application/x-ndjson", "no-store"]);
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="scoreroost-export-[\d-]{10}\.ndjson"$/);
    const text = await res.text();
    const lines = linesIn(text);
    expect(lines[0]).toEqual({ studio: { format: 1, id: ws, name: "Night\u2028Owl", made_at: expect.any(String), sign_in: { google: [], apple: [], play_games: [], steam: [] } } });
    expect(lines.filter((line) => "app" in line)).toEqual([{ app: { id: one.app.id, name: "One", test_of: null } }, { app: { id: two.app.id, name: "Two", test_of: null } }, { app: { id: test.id, name: "One (test)", test_of: one.app.id } }]);
    expect(lines.at(-1)).toEqual({ complete: { apps: 3, players: 4, lines: lines.length - 1 } });
    // The page asks first whether it may. That is no download, so it leaves no line.
    const files = () => env.DB.prepare("SELECT count(*) AS n FROM trail WHERE workspace = ? AND what IN ('studio.file', 'app.file')").bind(ws).first("n");
    for (const path of [`studios/${ws}`, `apps/${one.app.id}`]) expect(await (await bob.open(`/api/${path}/export?check=1`)).json()).toEqual({ ok: true });
    expect(await files()).toBe(1);
    // The lines of an app are those of its own file.
    const own = linesIn(await (await bob.open(`/api/apps/${one.app.id}/export`)).text());
    expect(lines.slice(2, 2 + own.length)).toEqual(own);

    const { failed, tables } = await load(text);
    expect(failed).toBeNull();
    expect(tables.apps).toHaveLength(3);
    const day = NOW().slice(0, 10);
    const scores = [one, two].flatMap(({ app }, i) => ["p_1", "p_2"].flatMap((player, j) => [{ app: app.id, player, board: "best", period: null, score: 100 * (i + 1) + j }, { app: app.id, player, board: "day", period: day, score: 100 * (i + 1) + j }]));
    expect(tables.scores).toHaveLength(8);
    expect(tables.scores).toEqual(expect.arrayContaining(scores.map((score) => expect.objectContaining(score))));
    expect(tables.players!.map(({ app, id }) => [app, id])).toEqual([one, two].flatMap(({ app }) => [[app.id, "p_1"], [app.id, "p_2"]]));
    expect(JSON.parse(tables.players![0]!.data as string).balances).toEqual([{ currency: "coins", balance: 5 }]);
    expect(tables.passkeys).toEqual([one, two].map(({ app, device, handle }) => ({ app: app.id, player: "p_1", id: device.id, domain: "game.example", public_key: device.key, user_handle: handle, created_at: expect.any(String) })));
    expect(tables.boards).toHaveLength(6);
    // Nothing is dropped: what has no table of its own is there as a line.
    expect(tables.lines).toHaveLength(lines.length - 1 - 3 - 4 - 6);

    // A file that broke off, one that was changed and one that is not whole load nothing.
    const [broke, short] = [text.slice(0, -40), text.split("\n").filter((line) => !line.includes('"player":"p_2"')).join("\n")];
    for (const bad of [broke, short, text.replace(/\{"complete".*/, ""), text.replace(/\{"complete".*/, `{"incomplete":{"apps":["${one.app.id}"]}}`), text.replace('"format":1', '"format":2'), ""]) {
      const { failed, tables } = await load(bad);
      expect(failed).toMatch(/Error/);
      expect(tables).toEqual({});
    }
  });

  it("has the profile of an app with the files of its screenshots, in their order", async () => {
    const ann = await person("ann");
    const ws = await studio(ann);
    const { app } = await game(ws, ann, "One", 1);
    const words = { type: "game", name: "One", headline: "A line." };
    expect((await ann.open(`/api/apps/${app.id}/profile`, { method: "PUT", body: JSON.stringify(words), headers: { Origin: SITE, "Content-Type": "application/json" } })).status).toBe(200);
    const [wide, tall] = [png(1280, 720), png(720, 1280)];
    const ids: string[] = [];
    for (const [shape, body] of [["wide", wide], ["tall", tall]] as const) {
      const res = await ann.open(`/api/apps/${app.id}/profile/screenshots/${shape}`, { method: "POST", body: body as BodyInit, headers: { Origin: SITE, "Content-Type": "image/png" } });
      ids.push(((await res.json()) as { id: string }).id);
    }
    const screenshots = [{ id: ids[1], alt: "The end." }, { id: ids[0], alt: "The start." }];
    expect((await ann.open(`/api/apps/${app.id}/profile/screenshots`, { method: "PUT", body: JSON.stringify({ screenshots }), headers: { Origin: SITE, "Content-Type": "application/json" } })).status).toBe(200);

    const file = async () => {
      const text = await (await ann.open(`/api/studios/${ws}/export`)).text();
      expect((await load(text)).failed).toBeNull(); // The program of the docs takes these lines too, and its count is right.
      return linesIn(text);
    };
    const lines = await file();
    expect(lines[2]).toEqual({ profile: expect.objectContaining(words) });
    expect(lines[2]!.profile).not.toHaveProperty("screenshots");
    const shot = (id: string, shape: string, alt: string, data: Uint8Array) => ({ screenshot: { id, shape, alt, type: "image/png", data: Buffer.from(data).toString("base64") } });
    expect(lines.slice(3, 5)).toEqual([shot(ids[1]!, "tall", "The end.", tall), shot(ids[0]!, "wide", "The start.", wide)]);
    // A file that is gone since does not stop the rest.
    for (const { key } of (await env.FILES.list({ prefix: `studios/${ws}/` })).objects) await env.FILES.delete(key);
    expect((await file())[3]).toMatchObject({ screenshot: { id: ids[1], type: null, data: null } });
  });

  it("never ends as complete when an app cannot answer, and still has the others", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const ann = await person("ann");
    const ws = await studio(ann);
    const [one, two] = [await game(ws, ann, "One", 1), await game(ws, ann, "Two", 2)];
    const file = async () => linesIn(await (await ann.open(`/api/studios/${ws}/export`)).text());
    const whole = async () => (await file()).at(-1);
    const broken = { incomplete: { apps: [one.app.id] } };

    // The apps are asked in the order in which they were made.
    vi.spyOn(AppObject.prototype, "exportPart").mockImplementationOnce(() => {
      throw new Error("down");
    });
    const lines = await file();
    expect(lines.at(-1)).toEqual(broken);
    expect(lines.filter((line) => "player" in line)).toHaveLength(2);
    expect(lines.filter((line) => "app" in line).map((line) => line.app.id)).toEqual([one.app.id, two.app.id]);

    expect(await whole()).toHaveProperty("complete");
    await run("UPDATE app SET status = 'restoring' WHERE id = ?", one.app.id);
    expect(await whole()).toEqual(broken);
    await run("UPDATE app SET status = 'live' WHERE id = ?", one.app.id);
    // A restore that stopped half way leaves the app suspended, with a part of its players.
    await runInDurableObject(appObject(env, one.app), (object) => object.restorePart(['{"hold":true}']).catch(() => {}));
    expect(await whole()).toEqual(broken);
  });

  it("is for owners and admins, and for nobody of another studio", async () => {
    const { ann, bob, ws } = await pair();
    const [cat, eve] = [await person("cat"), await person("eve")];
    const hers = await studio(eve, "Hers");
    const routes = [["GET", "/export"], ["GET", "/copy-keys"], ["POST", "/copy-keys", makeKey().sent], ["POST", "/copy-keys/revoke", { prefix: "sr_ck_AAAAAA" }]] as const;
    for (const role of ["member", "viewer"] as const) {
      await put(ws, cat, role);
      for (const [method, path, body] of routes) expect(await said(cat, method, `/studios/${ws}${path}`, body), `${role} ${path}`).toEqual([403, "not_allowed"]);
    }
    for (const [method, path, body] of routes) expect(await said(eve, method, `/studios/${ws}${path}`, body), path).toEqual([404, "no_workspace"]);
    expect(await said(bob, "POST", `/studios/${ws}/copy-keys`, makeKey().sent)).toEqual([403, "not_allowed"]);

    // A key opens the studio that it was made for. An owner of two others cannot stop it.
    await game(ws, ann, "Ann's", 1);
    await game(hers, eve, "Eve's", 1);
    const [annKey, eveKey] = [await copyKey(ws, ann), await copyKey(hers, eve)];
    for (const [key, id, app] of [[annKey, ws, "Ann's"], [eveKey, hers, "Eve's"]] as const) {
      const lines = linesIn(await (await get(key)).text());
      expect([lines[0]!.studio.id, ...lines.filter((line) => "app" in line).map((line) => line.app.name)]).toEqual([id, app]);
    }
    expect(await said(eve, "POST", `/studios/${hers}/copy-keys/revoke`, { prefix: annKey.slice(0, 12) })).toEqual([404, "no_copy_key"]);
    expect(await fetched(annKey)).toEqual([200]);
  });
});

describe("a copy key", () => {
  it("is made by the owner after a fresh sign-in, and leaves its prefix, a hash, a line and mails", async () => {
    const { ann, bob, ws } = await pair();
    const cat = await person("cat");
    await put(ws, cat, "member");
    const { key, sent } = makeKey();
    await age(ann, 11);
    expect(await said(ann, "POST", `/studios/${ws}/copy-keys`, sent)).toEqual([403, "sign_in_again"]);
    expect(await first("SELECT 1 FROM copy_key WHERE workspace = ?", ws)).toBeNull();
    await age(ann, 0);
    for (const bad of [{ ...sent, prefix: key }, { ...sent, key }]) expect(await said(ann, "POST", `/studios/${ws}/copy-keys`, bad)).toEqual([422, "whole_key"]);
    for (const bad of [{ prefix: sent.prefix }, { ...sent, prefix: "sr_sk_AAAAAA" }, { ...sent, name: "x" }]) expect(await said(ann, "POST", `/studios/${ws}/copy-keys`, bad)).toEqual([400, "bad_request"]);
    mails = [];
    expect((await call(ann, "POST", `/studios/${ws}/copy-keys`, sent)).body).toEqual({ prefix: sent.prefix });
    await vi.waitFor(() => expect(mails).toHaveLength(2));
    expect(mails.map(({ to }) => to).sort()).toEqual([ann.email, bob.email].sort());
    expect(mails[0]).toMatchObject({ subject: "A new export key for your studio", text: expect.stringContaining('"Night Owl"') });
    // The same call again changes nothing and mails nobody.
    expect(await said(ann, "POST", `/studios/${ws}/copy-keys`, sent)).toEqual([200]);
    expect(mails).toHaveLength(2);
    expect(await first("SELECT * FROM copy_key WHERE workspace = ?", ws)).toEqual({ ...sent, workspace: ws, created_by: ann.id, created: expect.any(Number), last_used: null, revoked: null });

    expect(await fetched(key)).toEqual([200]);
    const list = async (who: Person) => (await call(who, "GET", `/studios/${ws}/copy-keys`)).body;
    await vi.waitFor(async () => expect(await list(bob)).toEqual({ keys: [{ prefix: sent.prefix, created: expect.any(Number), last_used: expect.any(Number) }] }));
    expect(await said(bob, "POST", `/studios/${ws}/copy-keys/revoke`, { prefix: sent.prefix })).toEqual([200]);
    expect(await list(ann)).toEqual({ keys: [] });
    expect(await fetched(key)).toEqual([401, "bad_copy_key"]);
    expect(await said(ann, "POST", `/studios/${ws}/copy-keys`, sent)).toEqual([422, "used_before"]);
    const { results } = await env.DB.prepare("SELECT who, what FROM trail WHERE workspace = ? AND what LIKE 'copy_key%' ORDER BY id").bind(ws).all();
    expect(results).toEqual([{ who: ann.id, what: "copy_key.add" }, { who: bob.id, what: "copy_key.revoke" }]);
  });

  it("is one of two at most, also when three are made at once", async () => {
    const { ann, ws } = await pair();
    const all = await Promise.all([1, 2, 3].map(() => said(ann, "POST", `/studios/${ws}/copy-keys`, makeKey().sent)));
    expect(all.sort()).toEqual([[200], [200], [422, "too_many_copy_keys"]]);
    expect(LIMITS.copyKeys).toBe(2);
    const { prefix } = (await first<{ prefix: string }>("SELECT prefix FROM copy_key WHERE workspace = ?", ws))!;
    expect(await said(ann, "POST", `/studios/${ws}/copy-keys/revoke`, { prefix })).toEqual([200]);
    await copyKey(ws, ann);
  });

  it("opens this one call, and no other key opens it", async () => {
    const { ann, ws } = await pair();
    const { app, key: secret, actor } = await game(ws, ann, "Game", 1);
    const copy = await copyKey(ws, ann);
    const { key: open } = (await addPublicKey(env.DB, actor, app, { name: "website", origins: [] })) as { key: string };
    for (const key of [null, secret, open, "sr_ck_short", makeKey().key]) expect(await fetched(key), String(key?.slice(0, 6))).toEqual([401, "bad_copy_key"]);
    for (const one of Object.keys(CALLS).filter((one) => one !== "GET /v1/studio/export")) {
      const [method, path] = one.split(" ") as [string, string];
      const at = path.replace(":key", copy).replace(/:\w+/g, "x");
      const [status, error] = await fetched(copy, at, SITE, { method, ...(method === "POST" || method === "PUT" ? { body: "{}" } : {}) });
      // Only a ticket opens a line of a module room, and it comes with a WebSocket.
      if (path === "/v1/module-rooms/connect") expect([one, status, error]).toEqual([one, 426, "upgrade_needed"]);
      else expect([one, status, error]).toEqual([one, 401, path.startsWith("/v1/public/") ? "bad_public_key" : "bad_key"]);
    }
    expect(await fetched(copy, "/v1/studio/export", SITE, { method: "POST" })).toEqual([401, "bad_key"]);
    expect((await get(copy, "/mcp", new URL(env.MCP_URL).origin, { method: "POST", body: "{}" })).status).toBe(401);
    expect((await get(copy, `/api/studios/${ws}/export`)).status).toBe(401);
    // With the address of the public key too, and as the secret of a guest.
    expect((await fetched(copy, `/v1/public/${open}/events`, SITE, { method: "POST", body: "{}" }))[0]).not.toBe(200);
  });

  it("gives each refusal that the reference lists", async () => {
    const { ann, ws } = await pair();
    const key = await copyKey(ws, ann);
    const tries: Record<string, () => ReturnType<typeof fetched>> = {
      https_required: () => fetched(key, undefined, SITE.replace("https:", "http:")),
      bad_copy_key: () => fetched(makeKey().key),
      studio_frozen: async () => {
        await run("UPDATE workspace SET frozen = 1 WHERE id = ?", ws);
        const answer = await fetched(key);
        await run("UPDATE workspace SET frozen = NULL WHERE id = ?", ws);
        return answer;
      },
      slow_down: async () => {
        const limit = countingLimit("LIMIT_OPEN", 0);
        const answer = await fetched(makeKey().key);
        limit.mockRestore();
        return answer;
      },
      over_budget: async () => {
        // Without an app the file has nothing to read, and no limit to reach.
        await createApp(env.DB, { user: ann.id, workspace: ws, role: "owner" }, "Full");
        await run("UPDATE workspace SET own_limits = ? WHERE id = ?", '{"rows_read":{"n":0,"per":"day"}}', ws);
        for (const path of ["export", "export?check=1"]) expect(((await (await ann.open(`/api/studios/${ws}/${path}`)).json()) as { error: string }).error, path).toBe("over_budget");
        const said = await fetched(key);
        await run("UPDATE workspace SET own_limits = NULL WHERE id = ?", ws);
        return said;
      },
      too_many_copies: async () => {
        await run("DELETE FROM verification");
        for (let i = 0; i < LIMITS.copiesADay; i++) expect(await fetched(key)).toEqual([200]);
        return fetched(key);
      },
    };
    const one = ALL_CALLS.find(({ id }) => id === "export-studio")!;
    expect(Object.keys(tries).sort()).toEqual([...alwaysOf(one), ...one.reasons].filter((reason) => reason !== "internal" && reason !== "busy").sort());
    for (const [reason, go] of Object.entries(tries)) expect(await go()).toEqual([statusOf(reason as "slow_down"), reason]);
    // The count is the studio's: a second key gives no fresh day. The page has none.
    const second = await get(await copyKey(ws, ann));
    expect([second.status, Number(second.headers.get("Retry-After"))]).toEqual([429, expect.any(Number)]);
    expect(Number(second.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await ann.open(`/api/studios/${ws}/export`)).status).toBe(200);
    // The example has the first two lines and the last one of a real file.
    const lines = linesIn(await (await ann.open(`/api/studios/${ws}/export`)).text());
    const example = one.example.answer as Record<string, object>[];
    for (const [real, shown] of [[lines[0]!, example[0]!], [lines.at(-1)!, example.at(-1)!]] as const) {
      expect(Object.keys(real)).toEqual(Object.keys(shown));
      expect(Object.keys(Object.values(real)[0])).toEqual(Object.keys(Object.values(shown)[0]!));
    }
  });

  it("does not reach the database with a wrong form, or after too many tries", async () => {
    const limit = countingLimit("LIMIT_OPEN", 1);
    const asks = vi.spyOn(env.DB, "prepare");
    for (const key of ["sr_ck_short", `sr_ck_${"x".repeat(44)}`]) expect(await fetched(key)).toEqual([401, "bad_copy_key"]);
    expect([asks.mock.calls.length, limit.mock.calls.length]).toEqual([0, 0]);
    expect(await fetched(makeKey().key)).toEqual([401, "bad_copy_key"]);
    const before = asks.mock.calls.length;
    expect(await fetched(makeKey().key)).toEqual([429, "slow_down"]);
    expect(asks.mock.calls.length).toBe(before);
  });
});

describe("a copy key when its studio changes", () => {
  const handOver = async (ws: string, from: Person, to: Known) => {
    expect(await said(from, "POST", `/studios/${ws}/handover`, { receiver: to.id, name: "Night Owl" })).toEqual([200]);
    expect(await said(to, "POST", `/studios/${ws}/handover/accept`, {})).toEqual([200]);
  };
  const revoked = (ws: string) => first<number | null>("SELECT count(*) AS n FROM copy_key WHERE workspace = ? AND revoked IS NOT NULL", ws).then((row) => (row as unknown as { n: number }).n);

  it("stops at a handover for good, and the former owner can make none", async () => {
    const { ann, bob, ws } = await pair();
    const old = await copyKey(ws, ann);
    // An offer alone changes nothing.
    expect(await said(ann, "POST", `/studios/${ws}/handover`, { receiver: bob.id, name: "Night Owl" })).toEqual([200]);
    expect(await fetched(old)).toEqual([200]);
    expect(await said(bob, "POST", `/studios/${ws}/handover/accept`, {})).toEqual([200]);
    expect(await fetched(old)).toEqual([401, "bad_copy_key"]);
    expect(await revoked(ws)).toBe(1);
    expect(await first("SELECT who FROM trail WHERE workspace = ? AND what = 'copy_key.revoke'", ws)).toEqual({ who: bob.id });
    expect(await said(ann, "POST", `/studios/${ws}/copy-keys`, makeKey().sent)).toEqual([403, "not_allowed"]);
    const fresh = await copyKey(ws, bob);
    expect(await fetched(fresh)).toEqual([200]);
    // The old one stays stopped when Ann gets the studio back.
    await handOver(ws, bob, ann);
    expect([await fetched(old), await fetched(fresh)]).toEqual([[401, "bad_copy_key"], [401, "bad_copy_key"]]);
    // Whoever made it can then leave or be removed. Nothing starts again.
    expect(await said(ann, "DELETE", `/people/${ws}/members/${bob.id}`)).toEqual([200]);
    expect(await fetched(fresh)).toEqual([401, "bad_copy_key"]);
  });

  it("opens nothing for a maker who is no owner any more, whatever its row says", async () => {
    const { ann, bob, ws } = await pair();
    const key = await copyKey(ws, ann);
    await run("UPDATE member SET role = 'admin' WHERE workspace = ? AND user = ?", ws, ann.id);
    await put(ws, bob, "owner");
    expect(await fetched(key)).toEqual([401, "bad_copy_key"]);
  });

  it("works while the studio closes, but no new one is made then", async () => {
    const { ann, ws } = await pair();
    const key = await copyKey(ws, ann);
    await run("UPDATE workspace SET state = 'closing', state_until = ? WHERE id = ?", Date.now() + 9e8, ws);
    expect(await fetched(key)).toEqual([200]);
    expect((await ann.open(`/api/studios/${ws}/export`)).status).toBe(200);
    expect(await said(ann, "POST", `/studios/${ws}/copy-keys`, makeKey().sent)).toEqual([403, "studio_closing"]);
    expect(await said(ann, "POST", `/studios/${ws}/copy-keys/revoke`, { prefix: key.slice(0, 12) })).toEqual([200]);
  });

  it("is refused while we stop the studio or its owner, and works again after", async () => {
    const { ann, ws } = await pair();
    const key = await copyKey(ws, ann);
    await run("UPDATE workspace SET frozen = 1 WHERE id = ?", ws);
    expect(await fetched(key)).toEqual([403, "studio_frozen"]);
    expect(await said(ann, "GET", `/studios/${ws}/export`)).toEqual([403, "studio_frozen"]);
    await run("UPDATE workspace SET frozen = NULL WHERE id = ?", ws);
    await run("INSERT INTO frozen_person VALUES (?, 1)", ann.id);
    expect(await fetched(key)).toEqual([401, "bad_copy_key"]);
    await run("DELETE FROM frozen_person WHERE user = ?", ann.id);
    expect(await fetched(key)).toEqual([200]);
  });

  it("goes with the studio, and stops with the account of its owner", async () => {
    const { ann, ws } = await pair();
    const key = await copyKey(ws, ann);
    await run("UPDATE workspace SET state = 'deleting' WHERE id = ?", ws);
    expect(await fetched(key)).toEqual([401, "bad_copy_key"]);
    await deleteStudio(env, ws);
    expect(await fetched(key)).toEqual([401, "bad_copy_key"]);
    expect(await first("SELECT 1 FROM copy_key WHERE workspace = ?", ws)).toBeNull();

    // This one has an admin, so it stays without an owner for a while.
    const { ann: eve, bob, ws: left } = await pair();
    const hers = await copyKey(left, eve);
    await deletePerson(env, eve.id);
    expect(await fetched(hers)).toEqual([401, "bad_copy_key"]);
    expect(await revoked(left)).toBe(1);
    expect(await said(bob, "POST", `/studios/${left}/take`, {})).toEqual([200]);
    expect(await fetched(hers)).toEqual([401, "bad_copy_key"]);
  });
});

it("has every kind of line on its page of the docs, and no other", () => {
  const own = lineOfApp.options.map((option) => Object.keys((option as { shape: object }).shape)[0]!);
  // A part has its own lines, each a shape or a choice of shapes. The first name in it says which line it is.
  const firsts = (shape: any): string[] => shape.options?.flatMap(firsts) ?? [Object.keys(shape.shape)[0]!];
  const kinds = [...own, ...lives().flatMap(({ shapes }) => (shapes ?? []).flatMap(firsts))];
  const ofRestore = ["deleted", "hold", "sweep", "join", "merged_of"]; // Only a restore writes these, and only our own copies have the last one. No file of a developer has them.
  const documented = KINDS.flatMap(([, , lines]) => lines.map(([kind]) => kind));
  expect(documented.sort()).toEqual(["studio", "app", "profile", "screenshot", "complete", "incomplete", ...kinds.filter((kind) => !ofRestore.includes(kind))].sort());
});
