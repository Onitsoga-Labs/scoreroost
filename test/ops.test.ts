import { createExecutionContext, runDurableObjectAlarm, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { app as routes } from "../worker/app";
import { AppObject, appObject } from "../worker/app-object";
import { DAY, dateOf, minuteName } from "../worker/app-object/day";
import * as backup from "../worker/backup";
import { type Actor, addKey, appIn, createApp, hashOfKey } from "../worker/apps";
import { wordingState } from "../worker/clef-words";
import type { OpsAppInfo, OpsApps, OpsAudit, OpsErrors, OpsOverview, OpsPeople, OpsPersonInfo, OpsSettings, OpsUsage, OpsUsageDay } from "../worker/contract";
import { cost } from "../worker/cost";
import { limitsOfLevel, near, reserveNeurons } from "../worker/guard";
import { runJob } from "../worker/jobs";
import { sendMail } from "../worker/mail";
import { ops } from "../worker/ops";
import { report } from "../worker/report";
import { setup } from "../worker/schemas";
import { watch } from "../worker/watch";
import { Person, SITE, secretFor, studioOf, worker } from "./agent";
import { history } from "./history";
import { room } from "./room";
import { turns } from "./wait";

type Mail = { to: string; subject: string; text: string };
/** The one outside service here: Cloudflare's email binding. A test that sends mail puts this one in. */
const post = { fails: false, sent: [] as Mail[] };
const mail = (on: boolean) =>
  Object.assign(env, {
    MAIL_FROM: on ? "sign-in@scoreroost.test" : "",
    EMAIL: { send: async (sent: Mail) => (post.fails ? Promise.reject(new Error("no")) : void post.sent.push(sent)) },
  });

const HOUR = 3_600_000;
const MINUTE = 60_000;
const owner = new Person("owner@scoreroost.test");
const ann = new Person("ann@scoreroost.test");
const bob = new Person("bob@scoreroost.test");

type Made = { actor: Actor; app: string; key: string; prefix: string };
let anns: Made;
let bobs: Made;

/** A person with a workspace, one app and one key. */
async function make(who: Person, name: string): Promise<Made> {
  await who.signIn();
  const user = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(who.email.toLowerCase()).first<string>("id"))!;
  const actor = await studioOf(env.DB, user);
  const app = (await createApp(env.DB, actor, name))!;
  const key = `sr_sk_${name.padEnd(43, "x")}`;
  const prefix = key.slice(0, 12);
  await addKey(env.DB, actor, (await appIn(env.DB, actor, app.id))!, { name: "server", prefix, hash: hashOfKey(key) });
  return { actor, app: app.id, key, prefix };
}

const v1 = (key: string, path: string, body?: unknown, more: Record<string, string> = {}) =>
  worker(`${SITE}/v1${path}`, { method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...more } });

const desk = async <T>(path: string, method = "GET", body?: unknown) => {
  const res = await owner.open(`/api/ops${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Origin: SITE, "Content-Type": "application/json" } });
  return { status: res.status, body: (await res.json()) as T };
};
const all = async <T = Record<string, unknown>>(query: string, ...values: unknown[]) => (await env.DB.prepare(query).bind(...values).all<T>()).results;
const audited = () => all("SELECT what, target, detail FROM ops_audit ORDER BY id");
const clear = (...tables: string[]) => env.DB.batch(tables.map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
/** report() does not wait, so the test does. */
const settle = () => turns(150);
const at = (time: number) => (vi.useFakeTimers({ toFake: ["Date"] }), vi.setSystemTime(time));

beforeAll(async () => {
  await owner.signIn();
  mail(false);
  anns = await make(ann, "anns-game");
  bobs = await make(bob, "bobs-game");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  mail(false);
  Object.assign(post, { fails: false, sent: [] });
});

it("says to who is signed out only that, answers 404 to everybody but the owner, on every address and method below /api/ops, and changes nothing", async () => {
  const calls: [string, string, unknown?][] = [
    ["GET", ""],
    ["GET", "/"],
    ["GET", "/nothing"],
    ["GET", "/overview?days=30"],
    ["GET", "/people"],
    ["POST", "/people", { email: "new@example.com" }],
    ["GET", `/people/${bobs.actor.user}`],
    ["POST", `/people/${bobs.actor.user}/freeze`, { frozen: true }],
    ["POST", `/people/${bobs.actor.user}/sign-out`, {}],
    ["DELETE", `/people/${bobs.actor.user}`, { email: bob.email }],
    ["GET", "/apps"],
    // Another person's app, and her own: the desk is closed for both.
    ...[bobs, anns].flatMap(({ app, prefix }): [string, string, unknown?][] => [
      ["GET", `/apps/${app}`],
      ["PATCH", `/apps/${app}`, { status: "suspended" }],
      ["POST", `/apps/${app}/keys/revoke`, { name: "server", prefix }],
      ["POST", `/apps/${app}/restore`, { date: "2026-12-22" }],
    ]),
    ["GET", "/usage"],
    ["GET", "/usage/2026-12-22"],
    ["GET", "/errors"],
    ["POST", "/errors/0123456789abcdef/solve", {}],
    ["POST", "/jobs/clean/run", {}],
    ["GET", "/audit"],
    ["GET", "/ending"],
    ["GET", "/mail"],
    ["POST", "/mail/test", { to: "x@example.com" }],
    ["POST", "/mail/confirm", { to: "x@example.com", code: "123456" }],
    ["DELETE", "/mail/alert-to"],
    ["PUT", "/ending", { from: null, last_day: "2027-12-31", word: "end the service" }],
    ["DELETE", "/ending", { from: "2027-12-31" }],
    ["GET", "/license"],
    ["PUT", "/license", { key: "srl1.a.b.c" }],
    ["DELETE", "/license"],
    ["GET", "/settings"],
    ["PATCH", "/settings", { intake: "off" }],
    ["PUT", "/settings", { intake: "off" }],
    ["DELETE", "/settings"],
    ["HEAD", "/overview"],
    ["OPTIONS", "/overview"],
    // A body that does not fit says nothing either.
    ["PATCH", "/settings", { nonsense: "x".repeat(10_000) }],
  ];
  // Every route that the desk has, so that a new one is asked too. A made-up id stands in the place of each part.
  calls.push(...ops.routes.filter(({ method }) => method !== "ALL").map(({ method, path }): [string, string, unknown?] => [method, path.replace(/:\w+/g, "x"), method === "GET" ? undefined : {}]));
  // And nothing answers below /api/ops but the desk, which has the gate.
  expect(routes.routes.filter((route) => route.path.startsWith("/api/ops") && !ops.routes.some((own) => own.handler === route.handler)).map(({ method, path }) => `${method} ${path}`)).toEqual([]);
  const strangers: [string, (path: string, init: RequestInit & { headers: Record<string, string> }) => Promise<Response>][] = [
    ["signed out", (path, init) => worker(SITE + path, init)],
    ["ann", (path, init) => ann.open(path, init)],
  ];
  const before = { audit: await audited(), runs: await all("SELECT * FROM job_run"), apps: await all("SELECT status, limits_json FROM app"), people: await all("SELECT id FROM user ORDER BY id") };
  for (const [who, send] of strangers) {
    for (const [method, path, body] of calls) {
      const res = await send(`/api/ops${path}`, { method, body: body ? JSON.stringify(body) : undefined, headers: { Origin: SITE, "Content-Type": "application/json" } });
      // The same words as on every other address of ours, so that a stranger learns of no desk.
      const [status, answer] = who === "ann" ? [404, { error: "not_found" }] : [401, { error: "signed_out", message: "Sign in first." }];
      expect(res.status, `${who}: ${method} ${path}`).toBe(status);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      if (method !== "HEAD") expect(await res.json(), `${who}: ${method} ${path}`).toEqual(answer);
    }
    // Without our Origin a write gets what every address under /api gets.
    const [mine, unknown] = await Promise.all(["/api/ops/settings", "/api/nothing"].map((path) => send(path, { method: "PATCH", headers: {} })));
    expect([mine!.status, await mine!.json()]).toEqual([unknown!.status, await unknown!.json()]);
  }
  expect({ audit: await audited(), runs: await all("SELECT * FROM job_run"), apps: await all("SELECT status, limits_json FROM app"), people: await all("SELECT id FROM user ORDER BY id") }).toEqual(before);
  expect((await desk("/nothing")).body).toEqual({ error: "not_found" });
  expect((await desk("/overview")).status).toBe(200);
});

it("gives the code of the desk to the owner only", async () => {
  // The files of the build are not in this runtime, so a stand-in answers for them.
  Object.assign(env, { ASSETS: { fetch: async () => new Response("desk", { headers: { "Content-Type": "text/javascript", "Cache-Control": "public, max-age=0" } }) } });
  const file = `${SITE}/assets/ops-a1B2.js`;
  for (const res of [await worker(file, {}), await ann.open("/assets/ops-a1B2.js", {})]) expect([res.status, await res.text()]).toEqual([404, '{"error":"not_found"}']);
  const mine = await owner.open("/assets/ops-a1B2.js", {});
  expect([mine.status, mine.headers.get("Content-Type"), mine.headers.get("Cache-Control"), await mine.text()]).toEqual([200, "text/javascript", "no-store", "desk"]);
  // Without these two, the file is served before the Worker sees the request, or its code is in a public file.
  const config = Object.values(import.meta.glob<string>(["../wrangler.app.jsonc", "../vite.config.ts"], { query: "?raw", import: "default", eager: true })).join("\n");
  expect(/"run_worker_first": \[(.*)\]/.exec(config)![1]).toContain('"/assets/ops-*"');
  expect(/plugins: \[(.*)\]/.exec(config)![1]).toContain("deskAlone");
});

it("gives the owner the same 404 for an app, a person or a cause that does not exist", async () => {
  for (const [method, path, body, error] of [
    ["GET", "/apps/nope", undefined, "no_app"],
    ["GET", "/apps/%20", undefined, "no_app"],
    ["PATCH", "/apps/nope", { status: "live" }, "no_app"],
    ["POST", "/apps/nope/keys/revoke", { name: "a", prefix: "b" }, "no_app"],
    ["POST", "/apps/nope/restore", { date: "2026-12-22" }, "no_app"],
    ["GET", "/people/nope", undefined, "no_person"],
    ["POST", "/people/nope/freeze", { frozen: true }, "no_person"],
    ["POST", "/people/nope/sign-out", {}, "no_person"],
    ["DELETE", "/people/nope", { email: "a@b.test" }, "no_person"],
    ["POST", "/errors/nope/solve", {}, "no_error"],
    ["POST", "/jobs/constructor/run", {}, "not_found"],
  ] as const) {
    const res = await desk<{ error: string }>(path, method, body);
    expect([res.status, res.body.error], `${method} ${path}`).toEqual([404, error]);
  }
});

it("refuses what does not fit, before it changes anything", async () => {
  const before = await audited();
  for (const [method, path, body] of [
    ["PATCH", `/apps/${anns.app}`, {}],
    ["PATCH", `/apps/${anns.app}`, { name: "x" }],
    ["PATCH", `/apps/${anns.app}`, { status: "deleting" }],
    ["PATCH", `/apps/${anns.app}`, { status: "live", daily_budget: 5 }],
    ["PATCH", "/settings", {}],
    ["PATCH", "/settings", { intake: "maybe" }],
    ["PATCH", "/settings", { other: "on" }],
    ["POST", `/people/${anns.actor.user}/freeze`, { frozen: "yes" }],
    ["GET", "/overview?days=0", undefined],
    ["GET", "/audit?nonsense=1", undefined],
  ] as const) {
    const res = await desk<{ error: string }>(path, method, body);
    expect([res.status, res.body.error], `${method} ${path} ${JSON.stringify(body)}`).toEqual([400, "bad_request"]);
  }
  expect((await desk("/settings", "PATCH", { intake: "x".repeat(5000) })).status).toBe(413);
  expect(await audited()).toEqual(before);
});

it("freezes a person with their studio and opens it again, and keeps both in the audit", async () => {
  await clear("ops_audit");
  const user = anns.actor.user;
  const freeze = (frozen: boolean) => desk(`/people/${user}/freeze`, "POST", { frozen });
  expect((await freeze(true)).body).toEqual({ frozen: true });
  expect((await ann.open("/api/apps")).status).toBe(403);
  // Their own copy and the deletion of the account stay open.
  for (const path of ["/api/me", "/api/account", "/api/account/copy"]) expect((await ann.open(path)).status, path).toBe(200);
  expect((await v1(anns.key, "/boards")).status).toBe(403);
  expect((await v1(bobs.key, "/boards")).status).toBe(200);
  const since = await all("SELECT frozen FROM workspace WHERE id = ?", anns.actor.workspace);
  await freeze(true); // Again: it keeps the first moment.
  expect(await all("SELECT frozen FROM workspace WHERE id = ?", anns.actor.workspace)).toEqual(since);
  expect((await desk<OpsPersonInfo>(`/people/${user}`)).body.frozen).toBe(true);
  await freeze(false);
  expect(await all("SELECT * FROM frozen_person")).toEqual([]);
  expect((await ann.open("/api/apps")).status).toBe(200);
  expect((await v1(anns.key, "/boards")).status).toBe(200);
  expect(await audited()).toEqual(["no to yes", "yes to yes", "yes to no"].map((change) => ({ what: "person.freeze", target: user, detail: `frozen ${change}` })));
});

it("lists developers, shows one with their apps and changes, and signs them out everywhere", async () => {
  await clear("ops_audit");
  const { body } = await desk<OpsPeople>("/people");
  expect(body.next).toBe(null);
  expect(body.people.map(({ email }) => email).sort()).toEqual([ann.email, bob.email, owner.email]);
  expect(body.people.find(({ email }) => email === ann.email)).toMatchObject({ user: anns.actor.user, workspace: anns.actor.workspace, apps: 1, agents: 0, frozen: false, last_seen: expect.any(Number) });
  expect((await desk<OpsPeople>("/people?before=0")).body).toEqual({ people: [], next: null });

  const one = (await desk<OpsPersonInfo>(`/people/${anns.actor.user}`)).body;
  expect(one.list.map(({ id }) => id)).toEqual([anns.app]);
  expect(one.trail.map(({ what }) => what)).toContain("key.add full");
  expect(JSON.stringify(one.trail)).not.toContain(bobs.app);

  expect((await desk<{ ended: number }>(`/people/${anns.actor.user}/sign-out`, "POST", {})).body.ended).toBeGreaterThan(0);
  expect((await ann.open("/api/me")).status).toBe(401);
  expect((await bob.open("/api/me")).status).toBe(200);
  expect(await audited()).toEqual([{ what: "person.sign_out", target: anns.actor.user, detail: expect.stringMatching(/^sessions [1-9]\d* to 0$/) }]);
  await ann.signIn();
});

it("deletes a person only with their address typed, and writes the id and never the address", async () => {
  await clear("ops_audit");
  const dan = await make(new Person("dan@scoreroost.test"), "dans-game");
  const wrong = await desk<{ error: string }>(`/people/${dan.actor.user}`, "DELETE", { email: ann.email });
  expect([wrong.status, wrong.body.error]).toEqual([422, "confirm_mismatch"]);
  expect(await audited()).toEqual([]);
  expect((await desk(`/people/${dan.actor.user}`, "DELETE", { email: "Dan@scoreroost.test" })).body).toEqual({ deleted: true });
  expect(await all("SELECT id FROM user WHERE id = ?", dan.actor.user)).toEqual([]);
  expect(await audited()).toEqual([{ what: "person.delete", target: dan.actor.user, detail: "account to deleted" }]);
});

it("suspends and resumes an app, with the old and new value in the audit", async () => {
  await clear("ops_audit");
  const change = (body: object) => desk(`/apps/${anns.app}`, "PATCH", body);
  expect((await change({ status: "suspended" })).body).toEqual({ id: anns.app, status: "suspended" });
  expect((await v1(anns.key, "/boards")).status).toBe(403);
  await change({ status: "live" });
  expect((await v1(anns.key, "/boards")).status).toBe(200);
  expect(await audited()).toEqual([
    { what: "app.status", target: anns.app, detail: "status live to suspended" },
    { what: "app.status", target: anns.app, detail: "status suspended to live" },
  ]);
});

it("suspends and resumes a test app together with its live app", async () => {
  const [live, test] = ["with-a-test", "the-test-of-it"];
  const add = "INSERT INTO app (id, workspace, name, jurisdiction, created, test_of) SELECT ?, workspace, ?, 'eu', 0, ? FROM app WHERE id = ?";
  await env.DB.batch([env.DB.prepare(add).bind(live, "Paired", null, anns.app), env.DB.prepare(add).bind(test, "Paired (test)", live, anns.app)]);
  const states = async () => (await all<{ status: string }>("SELECT status FROM app WHERE id IN (?, ?) ORDER BY test_of IS NOT NULL", live, test)).map(({ status }) => status);
  await clear("ops_audit");
  await desk(`/apps/${live}`, "PATCH", { status: "suspended" });
  expect(await states()).toEqual(["suspended", "suspended"]);
  expect((await all<{ target: string }>("SELECT target FROM ops_audit WHERE what = 'app.status' ORDER BY target")).map(({ target }) => target)).toEqual([test, live].sort());
  await desk(`/apps/${live}`, "PATCH", { status: "live" });
  expect(await states()).toEqual(["live", "live"]);
  await env.DB.prepare("DELETE FROM app WHERE id IN (?, ?)").bind(test, live).run();
});

it("does not set an app live whose restore stopped half way", async () => {
  await desk(`/apps/${anns.app}`, "PATCH", { status: "suspended" });
  const object = appObject(env, (await appIn(env.DB, anns.actor, anns.app))!);
  const live = () => desk(`/apps/${anns.app}`, "PATCH", { status: "live" });
  await object.restorePart(['{"hold":true}']);
  expect(await live()).toMatchObject({ status: 422, body: { error: "closed_for_now", message: expect.stringContaining("Restore again") } });
  expect(await all("SELECT status FROM app WHERE id = ?", anns.app)).toEqual([{ status: "suspended" }]);
  await object.restorePart(['{"sweep":true}']);
  // Nor while its test app is half loaded, because that one goes live with it.
  await env.DB.prepare("INSERT INTO app (id, workspace, name, jurisdiction, status, created, test_of) SELECT 'half-test', workspace, 'half-test', jurisdiction, 'suspended', 0, id FROM app WHERE id = ?").bind(anns.app).run();
  await env.BACKUPS.put("apps/half-test/before-restore-2026-12-01T01-02-03-004Z.unfinished", "[]");
  expect(await live()).toMatchObject({ status: 422, body: { message: expect.stringContaining("half-test") } });
  expect(await all("SELECT status FROM app WHERE id IN (?, 'half-test')", anns.app)).toEqual([{ status: "suspended" }, { status: "suspended" }]);
  await env.BACKUPS.delete("apps/half-test/before-restore-2026-12-01T01-02-03-004Z.unfinished");
  expect((await live()).status).toBe(200);
  await env.DB.prepare("DELETE FROM app WHERE id = 'half-test'").run();
});

it("shows one app with its days, keys and the object's answer, and stops a key", async () => {
  await clear("ops_audit");
  const boards = await v1(anns.key, "/boards", { boards: [{ key: "all", title: "All", mode: "best" }] });
  expect(boards.status).toBe(200);
  const event = (player: string) => v1(anns.key, "/events", { player, occurred_at: new Date().toISOString(), scores: [{ board: "all", score: 5 }] }, { "Idempotency-Key": `${player}-1` });
  await event("player-one");
  await event("player-two");
  await runDurableObjectAlarm(appObject(env, { id: anns.app, jurisdiction: "eu" }));

  const { body } = await desk<OpsAppInfo>(`/apps/${anns.app}`);
  expect(body).toMatchObject({ id: anns.app, name: "anns-game", status: "live", user: anns.actor.user, events: 2, players: 2, month_players: 2, refused: 0, backups: [] });
  expect(body.rows).toBeGreaterThan(0);
  expect(body.storage).toBeGreaterThan(0);
  expect(body.days).toEqual([expect.objectContaining({ day: dateOf(Date.now()), events: 2, rows: body.rows, reasons: {} })]);
  expect(body.keys).toMatchObject([{ name: "server", prefix: anns.prefix, revoked: null }]);
  expect(body.live).toMatchObject({ last_minute: 2, last_hour: 2, last_event_at: expect.any(String), next_timer: expect.any(Number) });
  expect(JSON.stringify(body)).not.toContain("player-one");
  expect((await desk<OpsApps>("/apps")).body.apps.map(({ id }) => id).sort()).toEqual([anns.app, bobs.app].sort());

  const revoke = (name: string) => desk<{ error?: string }>(`/apps/${anns.app}/keys/revoke`, "POST", { name, prefix: anns.prefix });
  expect((await revoke("other")).body.error).toBe("no_key");
  // Another app's key, asked through this app.
  expect((await desk<{ error: string }>(`/apps/${anns.app}/keys/revoke`, "POST", { name: "server", prefix: bobs.prefix })).body.error).toBe("no_key");
  // Also one on its last day after a rotation.
  await env.DB.prepare("UPDATE api_key SET revoked = ? WHERE app = ?").bind(Date.now() + HOUR, anns.app).run();
  expect((await v1(anns.key, "/boards")).status).toBe(200);
  mail(true);
  post.sent = [];
  expect((await revoke("server")).body).toEqual({ revoked: true });
  expect((await v1(anns.key, "/boards")).status).toBe(401);
  expect((await revoke("server")).body.error).toBe("no_key");
  await vi.waitFor(() => expect(post.sent.map(({ to, subject }) => [to, subject])).toEqual([[ann.email, "We stopped a secret key of your app"]]));
  expect(post.sent[0]!.text).not.toMatch(/https?:|sr_sk_/);
  mail(false);
  expect(await audited()).toEqual([{ what: "key.revoke", target: anns.app, detail: `full key ${anns.prefix} live to revoked` }]);
});

it("restores an app from a copy that exists, and from no other day", async () => {
  await clear("ops_audit");
  const restore = (date: string) => desk<{ error?: string; players?: number }>(`/apps/${anns.app}/restore`, "POST", { date });
  expect((await restore(dateOf(Date.now() - DAY))).body.error).toBe("no_backup");
  expect(await audited()).toEqual([]);
  expect(await runJob(env, "backup", Date.now())).toBe(true);
  expect((await desk<OpsAppInfo>(`/apps/${anns.app}`)).body.backups).toMatchObject([{ date: dateOf(Date.now()) }]);
  expect((await restore(dateOf(Date.now()))).body).toEqual({ players: 2 });
  expect(await audited()).toEqual([{ what: "app.restore", target: anns.app, detail: `data of now to the copy of ${dateOf(Date.now())}` }]);
});

/** The first one is revoked by now. */
const newKey = async () => secretFor(anns.actor, (await appIn(env.DB, anns.actor, anns.app))!);

it("restores an app to a chosen minute, and says why it cannot", async () => {
  await clear("ops_audit");
  const key = await newKey();
  const minute = (back: number) => minuteName(Date.now() - back * MINUTE);
  const restore = (date: string) => desk<{ error?: string; players?: number }>(`/apps/${anns.app}/restore`, "POST", { date });
  const created = await env.DB.prepare("SELECT created FROM app WHERE id = ?").bind(anns.app).first("created");
  const since = (time: unknown) => env.DB.prepare("UPDATE app SET created = ? WHERE id = ?").bind(time, anns.app).run();
  await since(0);
  // There is no history on a computer, and nothing changes.
  expect(await restore(minute(30))).toMatchObject({ status: 503, body: { error: "no_history" } });
  expect(await restore(minute(-5))).toMatchObject({ status: 422, body: { error: "bad_minute" } });
  expect((await restore("at-2026-02-30T10-32Z")).body.error).toBe("bad_request");
  expect(await audited()).toEqual([]);
  expect((await v1(key, "/boards")).status).toBe(200);

  const target = { id: anns.app, jurisdiction: "eu" as const };
  const story = await history(target);
  try {
    await story.remember(Date.now() - 40 * MINUTE); // Before the first trip, which leaves a mark in the app for good.
    await runInDurableObject(appObject(env, target), (_, { storage }) => storage.kv.put("restore", { run: "old", at: 1 }));
    await story.remember(Date.now() - 60 * MINUTE);
    await runInDurableObject(appObject(env, target), (_, { storage }) => void storage.kv.delete("restore"));
    expect(await restore(minute(50))).toMatchObject({ status: 422, body: { error: "bad_minute" } });
    expect((await v1(key, "/boards")).status).toBe(200);
    await clear("ops_audit");
    const name = minute(30);
    expect((await restore(name)).body).toEqual({ players: 2 });
    expect((await audited()).map(({ what, detail }) => [what, what === "app.restore" ? detail : ""])).toEqual([["app.restore", `data of now to the copy of ${name}`], ["app.minute", ""]]);
    expect((await desk<OpsAppInfo>(`/apps/${anns.app}`)).body.backups.map(({ date }) => date)).toContain(name);
  } finally {
    story.end();
    await since(created);
  }
});

it("keeps an app closed for its keys and for the desk while it is at an earlier minute, also a suspended one", async () => {
  const key = await newKey();
  const set = (status: string, mark: string | null) => env.DB.prepare("UPDATE app SET status = ?, rewound_json = ? WHERE id = ?").bind(status, mark, anns.app).run();
  await set("suspended", JSON.stringify({ run: "x", back: null, since: Date.now(), at: Date.now(), was: "live" }));
  // A player's right passes where an app is suspended. Here it would be done in the past, and lost.
  const erase = () => worker(`${SITE}/v1/players/nobody?occurred_at=${encodeURIComponent(new Date().toISOString())}`, { method: "DELETE", headers: { Authorization: `Bearer ${key}` } });
  expect((await erase()).status).toBe(503);
  expect((await desk<{ error: string }>(`/apps/${anns.app}`, "PATCH", { status: "live" })).body.error).toBe("closed_for_now");
  // Also when it leaves right after the desk looked.
  vi.spyOn(backup, "halfRestored").mockResolvedValue(false);
  await desk(`/apps/${anns.app}`, "PATCH", { status: "live" });
  expect(await env.DB.prepare("SELECT status FROM app WHERE id = ?").bind(anns.app).first("status")).toBe("suspended");
  vi.restoreAllMocks();
  await set("suspended", null);
  expect((await erase()).status).toBe(200);
  await set("live", null);
  expect((await v1(key, "/boards")).status).toBe(200);
});

it("goes on with a restore when the browser goes away", async () => {
  expect(await runJob(env, "backup", Date.now())).toBe(true);
  const ctx = createExecutionContext();
  const kept = vi.spyOn(ctx, "waitUntil");
  let finish = (_: { players: number }) => {};
  const work = new Promise<{ players: number }>((done) => (finish = done));
  const restore = vi.spyOn(backup, "restoreApp").mockReturnValue(work);
  owner.fetch = async (input, init) => routes.fetch(new Request(input as RequestInfo, init), env, ctx);
  const answer = desk(`/apps/${anns.app}/restore`, "POST", { date: dateOf(Date.now()) });
  owner.fetch = worker;
  await vi.waitFor(() => expect(restore).toHaveBeenCalledOnce());
  let ended = false;
  const waits = Promise.all(kept.mock.calls.map(([one]) => one)).then(() => (ended = true));
  await settle();
  expect(ended).toBe(false); // The Worker stays for it, and not only for the answer.
  finish({ players: 2 });
  expect((await answer).body).toEqual({ players: 2 });
  await waits;
  await waitOnExecutionContext(ctx);
});

it("changes a setting without a deploy, and intake off refuses writes", async () => {
  await clear("ops_audit", "ops_setting");
  expect((await desk<OpsSettings>("/settings")).body).toEqual({ intake: "on", mcp: "on", alerts: "on", studio_moves: "on", directory: "off", check_pictures: "off", upload_wording: wordingState("uploads"), ai: true, quiet_login_months: "24", run_by: "", run_by_contact: "", run_by_notice: "", first_setup: "", last_day: "", email: false, alone: false });
  mail(true);
  expect((await desk("/settings", "PATCH", { sign_ups_per_day: "5" })).status).toBe(400); // There is no sign-up to open.
  expect((await desk<OpsSettings>("/settings", "PATCH", { intake: "off" })).body).toMatchObject({ intake: "off", email: true });
  const refused = await v1(bobs.key, "/boards", { boards: [{ key: "all", title: "All", mode: "best" }] });
  expect([refused.status, (await refused.json<{ error: string }>()).error]).toEqual([503, "closed_for_now"]);
  await desk("/settings", "PATCH", { intake: "on" });
  expect(await audited()).toEqual(["intake on to off", "intake off to on"].map((detail) => ({ what: `setting.${detail.split(" ")[0]}`, target: null, detail })));
  await clear("ops_setting");
});

it("says who runs the copy at sign-in and in each mail, and keeps it out of the audit", async () => {
  await clear("ops_audit", "ops_setting");
  mail(true);
  const door = async () => (await (await worker(`${SITE}/api/door`)).json()) as { run_by?: object };
  const letter = async () => {
    post.sent = [];
    expect(await sendMail(env, { to: "x@example.test", subject: "Hello", text: "Hello.\n" })).toBe(true);
    return post.sent[0]!.text;
  };
  expect(await door()).not.toHaveProperty("run_by");
  expect(await letter()).toBe("Hello.\n");
  for (const wrong of [{ run_by: "two\nlines" }, { run_by: "x".repeat(121) }, { run_by_contact: "call me" }, { run_by_notice: "http://owl.example/privacy" }, { run_by_notice: "javascript:alert(1)" }]) expect((await desk("/settings", "PATCH", wrong)).status, JSON.stringify(wrong)).toBe(400);
  const run_by = { name: "Night Owl Games", contact: "hello@owl.example", notice: "https://owl.example/privacy" };
  expect((await desk<OpsSettings>("/settings", "PATCH", { run_by: run_by.name, run_by_contact: run_by.contact, run_by_notice: run_by.notice })).body).toMatchObject({ run_by: run_by.name });
  expect((await door()).run_by).toEqual(run_by);
  expect(await letter()).toBe("Hello.\n\n--\nNight Owl Games runs this ScoreRoost.\nContact: hello@owl.example\nPrivacy notice: https://owl.example/privacy\n");
  expect(await audited()).toEqual(["run_by", "run_by_contact", "run_by_notice"].map((name) => ({ what: `setting.${name}`, target: null, detail: name })));
  await desk("/settings", "PATCH", { run_by: "" });
  expect(await door()).not.toHaveProperty("run_by");
  await clear("ops_audit", "ops_setting");
});

it("merges the audit with what developers did, filters it, and pages by time", async () => {
  await clear("ops_audit");
  await desk(`/apps/${bobs.app}`, "PATCH", { status: "suspended" });
  await desk(`/apps/${bobs.app}`, "PATCH", { status: "live" });
  const list = async (query: string) => (await desk<OpsAudit>(`/audit${query}`)).body;
  const bobsLines = (await list(`?workspace=${bobs.actor.workspace}`)).lines;
  expect(bobsLines.map(({ by, what }) => `${by} ${what}`)).toEqual(expect.arrayContaining(["owner app.status", "developer app.create", "developer key.add full"]));
  expect(JSON.stringify(bobsLines)).not.toContain(anns.app);
  // By name, and nothing that another person did is taken for the reader's own.
  expect(bobsLines).toContainEqual(expect.objectContaining({ what: "app.create", target: bobs.app, name: "bobs-game", you: false }));
  const me = await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(owner.email.toLowerCase()).first<string>("id");
  await env.DB.prepare("INSERT INTO trail (workspace, who, via, what, time) VALUES ('mine', ?, NULL, 'x', 1), ('mine', ?, 'client-1', 'y', 2)").bind(me, me).run();
  expect((await list("?workspace=mine")).lines.map(({ by, you, name }) => [by, you, name])).toEqual([["agent", true, null], ["developer", true, null]]);
  await env.DB.prepare("DELETE FROM trail WHERE workspace = 'mine'").run();
  expect(bobsLines.map(({ time }) => time)).toEqual([...bobsLines.map(({ time }) => time)].sort((a, b) => b - a));
  expect((await list(`?app=${bobs.app}`)).lines.every(({ target }) => target === bobs.app)).toBe(true);

  const insert = env.DB.prepare("INSERT INTO trail (workspace, who, via, what, time) VALUES ('many', 'u', 'client-1', 'x', ?)");
  // 99 lines, then three of the same millisecond over the edge of the page, then 20 older ones.
  await env.DB.batch(Array.from({ length: 122 }, (_, i) => insert.bind(i < 99 ? 10_000 - i : i < 102 ? 5_000 : 4_000 - i)));
  const first = await list("?workspace=many");
  expect([first.lines.length, first.next]).toEqual([102, 5_000]);
  expect(first.lines[0]).toMatchObject({ by: "agent", who: "u", detail: "client-1", target: "many" });
  const second = await list(`?workspace=many&before=${first.next}`);
  expect([second.lines.length, second.next]).toEqual([20, null]);
  await env.DB.prepare("DELETE FROM trail WHERE workspace = 'many'").run();
});

it("groups a failure by its cause, keeps addresses out, and opens a solved one again", async () => {
  await clear("ops_error", "ops_error_hour", "ops_audit");
  vi.spyOn(console, "error").mockImplementation(() => {});
  const start = Date.now();
  at(start);
  const fail = (n: number, more = {}) => report({ event: "request_failed", method: "GET", route: "/v1/boards/:board/view", name: "TypeError", message: `row ${n} of q7Xc2 broke for eve@example.com at 203.0.113.9`, ...more });
  const rows = () => all<{ cause: string; times: number; solved: number | null; message: string; app: string | null; place: string }>("SELECT * FROM ops_error");
  const lines = vi.spyOn(console, "error").mockImplementation(() => {});
  fail(1);
  await settle();
  fail(2);
  fail(3);
  await settle();
  expect(lines).toHaveBeenCalledTimes(1); // The log is billed too.
  expect(await rows()).toMatchObject([{ times: 1, solved: null, place: "request_failed GET /v1/boards/:board/view" }]); // One write in a minute.
  at(start + 2 * MINUTE);
  fail(4, { app: anns.app });
  await settle();
  const [row, ...others] = await rows();
  expect(others).toEqual([]);
  expect(row).toMatchObject({ times: 4, app: anns.app, message: "row 4 of q7Xc2 broke for [email] at [address]" });
  expect(await all("SELECT sum(times) AS n FROM ops_error_hour")).toEqual([{ n: 4 }]);

  expect((await desk<OpsErrors>("/errors")).body.errors).toMatchObject([{ cause: row!.cause, times: 4, solved: null }]);
  expect((await desk(`/errors/${row!.cause}/solve`, "POST", {})).body).toEqual({ solved: true });
  expect((await desk(`/errors/${row!.cause}/solve`, "POST", {})).body).toEqual({ solved: true });
  expect((await desk<OpsErrors>("/errors")).body.errors[0]!.solved).toEqual(expect.any(Number));
  expect(await audited()).toEqual([{ what: "error.solve", target: row!.cause, detail: "open to solved" }]);
  at(start + 4 * MINUTE);
  fail(5);
  await settle();
  expect(await rows()).toMatchObject([{ times: 5, solved: null }]);
  // Another name is another cause.
  fail(6, { name: "RangeError" });
  await settle();
  expect(await rows()).toHaveLength(2);
});

it("takes every form of our secrets out of a message", async () => {
  await clear("ops_error", "ops_error_hour");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const forms = ["sk", "ck", "ak", "pk", "pt", "ps", "wh", "rc"].map((kind) => `sr_${kind}_${"a-_1".repeat(8)}`);
  report({ event: "request_failed", route: "/v1/public/:key/runs", name: "Error", message: `bad ${forms.join(" ")}` });
  await settle();
  expect(await all("SELECT message FROM ops_error")).toEqual([{ message: `bad ${forms.map(() => "[key]").join(" ")}` }]);
  expect(JSON.stringify(log.mock.calls)).not.toContain("a-_1");
});

it("sends one email for a cause in 6 hours, also when D1 is down, and tries again when it did not go out", async () => {
  await clear("ops_error", "ops_alert", "ops_setting");
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  mail(true);
  const start = Date.now() + DAY;
  const fail = async (job: string, time: number) => {
    at(time);
    report({ event: "job_failed", job, name: "Error", message: "boom" });
    await settle();
  };
  await fail("one", start);
  await fail("one", start + 2 * MINUTE);
  await fail("one", start + 6 * HOUR - MINUTE);
  expect(post.sent).toHaveLength(1);
  expect(post.sent[0]).toMatchObject({ to: "owner@scoreroost.test", subject: "ScoreRoost: Error in job_failed one" });
  expect(post.sent[0]!.text).toContain("What failed: Error: boom\nWhere: job_failed one\nHow often: 1 since ");
  expect(post.sent[0]!.text).toContain(`${SITE}/ops/errors`);
  await fail("one", start + 6 * HOUR + 2 * MINUTE);
  expect(post.sent).toHaveLength(2);
  expect(post.sent[1]!.text).toContain("How often: 4 since ");

  post.fails = true;
  await fail("two", start);
  expect(await all("SELECT * FROM ops_alert WHERE sent = ?", start)).toHaveLength(0);
  post.fails = false;
  await fail("two", start + 2 * MINUTE);
  expect(post.sent).toHaveLength(3);

  await env.DB.prepare("INSERT INTO ops_setting VALUES ('alerts', 'off')").run();
  await fail("three", start);
  expect(post.sent).toHaveLength(3);
  await clear("ops_setting");

  await env.DB.batch(["ops_error", "ops_alert"].map((table) => env.DB.prepare(`ALTER TABLE ${table} RENAME TO away_${table}`)));
  said.mockClear();
  await fail("four", start);
  await fail("four", start + 2 * MINUTE);
  await env.DB.batch(["ops_error", "ops_alert"].map((table) => env.DB.prepare(`ALTER TABLE away_${table} RENAME TO ${table}`)));
  expect(said.mock.calls.flat().join()).toContain('"job":"four"');
  expect(post.sent).toHaveLength(4);
  expect(post.sent[3]!.subject).toContain("four");
});

it("puts what needs the owner in order, the worst first, and says nothing when there is nothing", async () => {
  await clear("ops_error", "job_run", "usage_day", "ops_setting");
  const needs = async () => (await desk<OpsOverview>("/overview")).body.needs;
  mail(true);
  expect(await needs()).toMatchObject([{ kind: "alerts", text: "Nobody has tested yet whether email from this copy arrives." }]);
  await desk("/mail/test", "POST", {});
  expect(await needs()).toEqual([]);

  const now = Date.now();
  const usage = (app: string, events: number, refused = "{}") => env.DB.prepare("INSERT INTO usage_day VALUES (?, ?, ?, 3, 2, 2, ?, 10, 1000, 0, 0, 0)").bind(app, dateOf(now), events, refused);
  const run = (job: string, started: number, ok: number) => env.DB.prepare("INSERT INTO job_run (job, started, ended, ok) VALUES (?, ?, ?, ?)").bind(job, started, started, ok);
  await env.DB.batch([
    env.DB.prepare("UPDATE app SET created = ?").bind(now - 3 * DAY),
    // 10 rows are written of 20 a day, and no call is left of 5.
    env.DB.prepare("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('limits', ?)").bind(JSON.stringify({ copy: { rows_written: 38, requests: 6 } })),
    // The number of a studio is its own affair.
    env.DB.prepare("UPDATE app SET limits_json = '{\"rows_written\":{\"n\":10,\"per\":\"day\"}}' WHERE id = ?").bind(anns.app),
    usage(anns.app, 55),
    usage(bobs.app, 40, '{"over_budget":1}'),
    env.DB.prepare("INSERT INTO ops_error (cause, place, name, message, app, first, last, times, solved) VALUES ('c1', 'tool_failed save_boards', 'Error', 'm', NULL, 1, 2, 3, NULL), ('c2', 'x', 'Error', 'm', NULL, 1, 2, 1, 5)"),
    run("watch", now, 1),
    run("clean", now, 0),
    run("finish_deletions", now - 2 * DAY, 1),
    run("studios", now - 27 * HOUR, 1),
    run("backup", now - 27 * HOUR, 1),
  ]);
  mail(false);
  const list = await needs();
  expect(list.map(({ kind, text }) => [kind, text])).toEqual([
    ["error", expect.stringMatching(/^[A-Z].+\. It happened 3 times \(Error\)\.$/)],
    ["budget", "100% of today's limit for calls is used."],
    ["backup", "The newest backup is older than 26 hours."],
    ["job", "The job clean failed."],
    ["job", "The job logins did not run in 26 hours."],
    ["job", "The job finish_deletions did not run in 26 hours."],
    ["job", "The job studios did not run in 26 hours."],
    ["job", "The job steam_deleted did not run in 26 hours."],
    ["job", "The job backup did not run in 26 hours."],
    ["job", "The job restores did not run in 26 hours."],
    ["job", "The job goodbyes did not run in 26 hours."],
    ["job", "The job voided did not run in 26 hours."],
    ["alerts", "No warning mail can reach you. The copy has no sender address for email."],
    ["budget", "52% of today's limit for scores and changes is used."],
  ]);
  expect(list.map(({ to }) => to)).toEqual(["/ops/errors", "/ops/limits", ...Array(10).fill("/ops/errors/jobs"), "/ops/settings/mail", "/ops/limits"]);
  await env.DB.prepare("UPDATE app SET limits_json = NULL").run();
  await clear("ops_setting");

  const jobs = (await desk<OpsErrors>("/errors")).body.jobs;
  expect(jobs.map(({ job, late }) => [job, late])).toEqual([["clean", false], ["logins", true], ["finish_deletions", true], ["studios", true], ["steam_deleted", true], ["backup", true], ["watch", false], ["restores", true], ["goodbyes", true], ["voided", true]]);
  expect(jobs[0]!.runs).toEqual([{ started: now, ended: now, ok: false, note: null }]);
});

it("says on the desk that no more agents can register today", async () => {
  const lines = async () => (await desk<OpsOverview>("/overview")).body.needs.filter(({ kind }) => kind === "agents");
  const count = (taken: number, until: number) =>
    env.DB.prepare("INSERT OR REPLACE INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES ('agents registered', 'agents registered', ?, ?, '', '')").bind(String(taken), new Date(until).toISOString()).run();
  await count(999, Date.now() + HOUR);
  expect(await lines()).toEqual([]);
  await count(1000, Date.now() + HOUR);
  expect(await lines()).toEqual([{ kind: "agents", text: "Too many new agents connected today. The next ones wait until midnight UTC.", to: "/ops/settings/switches", since: Date.parse(dateOf(Date.now())) }]);
  await count(1000, Date.now() - HOUR); // A count of an earlier day.
  expect(await lines()).toEqual([]);
});

it("counts each day and today for the overview", async () => {
  const { body } = await desk<OpsOverview>("/overview?days=3");
  expect(body.days.map(({ day }) => day)).toEqual([2, 1, 0].map((ago) => dateOf(Date.now() - ago * DAY)));
  expect(body.today).toEqual(body.days[2]);
  // The two lines of the test before.
  expect(body.today).toMatchObject({ apps: 2, events: 95, players: 4, refused: 1, rows: 20, sign_ups: 3 });
  expect(body.today.cost).toBeCloseTo(cost({ rows_written: 20, requests: 6, storage: 2000 }), 12);
  expect([body.apps, body.people]).toEqual([2, 3]);
});

it("watches for the limits of the copy, late jobs, the backup and a jump", async () => {
  await clear("job_run", "usage_day", "ops_alert");
  mail(true);
  // A day of its own, so that no email of another test counts.
  const now = Date.parse(`${dateOf(Date.now() + 10 * DAY)}T12:00:00Z`);
  at(now);
  const usage = (app: string, ago: number, events: number, rows: number) => env.DB.prepare("INSERT INTO usage_day VALUES (?, ?, ?, 0, 0, 0, '{}', ?, 0, 0, 0, 0)").bind(app, dateOf(now - ago * DAY), events, rows);
  await env.DB.batch([
    env.DB.prepare("UPDATE app SET created = ?").bind(now - HOUR),
    env.DB.prepare("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('limits', ?)").bind(JSON.stringify({ copy: { rows_written: 500_000 } })),
    usage(anns.app, 0, 60, 200_000),
    ...[1, 2, 3, 4, 5, 6, 7].map((ago) => usage(anns.app, ago, 1, 40_000)),
    // Not five times as much.
    usage(bobs.app, 0, 10, 150_000),
    ...[1, 2, 3, 4, 5, 6, 7].map((ago) => usage(bobs.app, ago, 1, 40_000)),
    env.DB.prepare("INSERT INTO job_run (job, started, ended, ok) VALUES ('clean', ?, ?, 1), ('watch', ?, NULL, NULL)").bind(now - 27 * HOUR, now - 27 * HOUR, now),
  ]);
  await env.DB.prepare("UPDATE usage_day SET rows_written = 100001 WHERE app = ? AND day = ?").bind(bobs.app, dateOf(now)).run();
  expect(await watch(env, now)).toBe("1 near a limit, 9 late jobs, backup fine, 1 jumps");
  const subjects = () => post.sent.map(({ subject }) => subject);
  // Ann's app is over the part of the copy's day that one studio may use.
  expect(post.sent.filter(({ to }) => to === ann.email)).toMatchObject([{ subject: "A limit of your studio is reached" }]);
  post.sent = post.sent.filter(({ to }) => to !== ann.email);
  expect(subjects()).toEqual([
    "ScoreRoost: 60% of today's limit for scores and changes is used",
    "ScoreRoost: the job clean is late",
    "ScoreRoost: the job logins is late",
    "ScoreRoost: the job finish_deletions is late",
    "ScoreRoost: the job studios is late",
    "ScoreRoost: the job steam_deleted is late",
    "ScoreRoost: the job backup is late",
    "ScoreRoost: the job restores is late",
    "ScoreRoost: the job goodbyes is late",
    "ScoreRoost: the job voided is late",
    "ScoreRoost: an app writes far more than before",
  ]);
  expect(post.sent[0]!.text).toBe(`60% of today's limit for scores and changes is used: 300,001 of 500,000.\nAt 70% of what one day may use, this stops first: Calls straight from your games are refused then when they save something. Boards still show, and your own server still gets through. At 90% of what one day may use it counts as full. Nothing new is saved then: no scores, no players and no changes. Boards still show, and players can still be deleted.\nChange it on the desk: ${SITE}/ops/limits`);
  post.sent = [];
  await watch(env, now + HOUR);
  expect(subjects()).toEqual([]);
  // Each step says it once more.
  await env.DB.prepare("UPDATE usage_day SET rows_written = 360000 WHERE app = ? AND day = ?").bind(anns.app, dateOf(now)).run();
  await watch(env, now + 2 * HOUR);
  // At 90% everything new stops, and that is one mail and not two. The studios hear it without a number.
  expect(subjects().sort()).toEqual(["A limit of your studio is reached", "A limit of your studio is reached", "ScoreRoost: the limit for scores and changes is reached"]);
  expect(post.sent[0]!.text).toContain("The limit for scores and changes is reached: 460,001 of 500,000 today.");
  await clear("ops_setting");
});

it("says when the object of an app nears what Cloudflare gives one", async () => {
  await clear("usage_day", "ops_alert", "job_run");
  mail(true);
  const now = Date.now();
  const holds = (storage: number) => env.DB.prepare("INSERT OR REPLACE INTO usage_day VALUES (?, ?, 0, 0, 0, 0, '{}', 0, ?, 0, 0, 0)").bind(anns.app, dateOf(now - DAY), storage).run();
  const mails = async () => {
    post.sent = [];
    await watch(env, now);
    return post.sent.filter(({ subject }) => subject === "ScoreRoost: an app has little room left").length;
  };
  const said: unknown[] = [];
  for (const gb of [0.79, 0.8, 0.99, 1, 7.9, 8, 11]) {
    await holds(gb * 1e9);
    const { needs } = (await desk<OpsOverview>("/overview?days=2")).body;
    said.push([gb, needs.filter(({ kind }) => kind === "size").map(({ text }) => /of the (\d+) GB/.exec(text)![1]).join(), await mails()]);
  }
  expect(said).toEqual([[0.79, "", 0], [0.8, "1", 1], [0.99, "1", 0], [1, "", 0], [7.9, "", 0], [8, "10", 1], [11, "10", 0]]);
});

it("tells the owner of a studio about its own limits, once for each step and day, and tries again when a mail did not go out", async () => {
  await clear("usage_day", "ops_alert", "verification");
  mail(true);
  const now = Date.parse(`${dateOf(Date.now() + 20 * DAY)}T12:00:00Z`);
  at(now);
  // Bob is an admin in Ann's studio, and the owner of the desk a member.
  const root = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(owner.email).first<string>("id"))!;
  const join = (user: string, role: string) => env.DB.prepare("INSERT INTO member VALUES (?, ?, ?, ?)").bind(anns.actor.workspace, user, role, now).run();
  await join(bobs.actor.user, "admin");
  await join(root, "member");
  await env.DB.batch([
    env.DB.prepare("UPDATE app SET limits_json = '{\"rows_written\":{\"n\":1000,\"per\":\"day\"}}' WHERE id = ?").bind(anns.app),
    env.DB.prepare("INSERT INTO usage_day VALUES (?, ?, 790, 0, 0, 0, '{}', 0, 0, 0, 0, 0), (?, ?, 10, 0, 0, 0, '{}', 0, 0, 0, 0, 0)").bind(anns.app, dateOf(now), bobs.app, dateOf(now)),
  ]);
  const used = (n: number) => env.DB.prepare("UPDATE usage_day SET rows_written = ? WHERE app = ? AND day = ?").bind(n, anns.app, dateOf(now)).run();
  const heard = async (hour: number) => {
    post.sent = [];
    at(now + hour * HOUR);
    await watch(env, now + hour * HOUR);
    return post.sent.filter(({ subject }) => /^A limit (of|stops) .*your app/.test(subject)).map(({ to, subject, text }) => [to, subject, text.split("\n")[0]]);
  };
  expect(await heard(0)).toEqual([]);
  await used(760);
  post.fails = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await heard(1)).toEqual([]);
  post.fails = false;
  // The stop at 70% takes the place of the warning at 75%.
  expect(await heard(2)).toEqual([[ann.email, "A limit stops games and visitors in your app", 'In your app "anns-game", games and visitors have used their part of the limit for scores and changes: 760 of 1,000 today.']]);
  expect(await heard(3)).toEqual([]);
  await used(930);
  expect(await heard(4)).toEqual([[ann.email, "A limit of your app is reached", 'In your app "anns-game", the limit for scores and changes is reached: 930 of 1,000 today.']]);
  // Nothing of the copy or of another studio is in it.
  expect(post.sent.map(({ text }) => text).join()).not.toMatch(/copy|desk|bobs/);
  expect(await heard(5)).toEqual([]);
  // Many at once are one mail, and an owner gets 3 of them a day, so that a studio cannot use up the mails of all others.
  await env.DB.prepare("UPDATE app SET limits_json = ? WHERE id = ?").bind(JSON.stringify(Object.fromEntries(["rows_written", "requests", "rows_read"].map((product) => [product, { n: 100, per: "day" }]))), anns.app).run();
  const use = (n: number) => env.DB.prepare("UPDATE usage_day SET rows_written = ?1, requests = ?1, rows_read = ?1 WHERE app = ?2 AND day = ?3").bind(n, anns.app, dateOf(now)).run();
  const mails = async (hour: number) => (await heard(hour), post.sent.filter(({ to }) => to === ann.email));
  await use(55);
  const [one, ...more] = await mails(6);
  expect([more, one!.subject]).toEqual([[], "3 limits in your studio are nearly used"]);
  expect(one!.text.match(/In your app "anns-game", 55% of/g)).toHaveLength(3);
  await use(95);
  expect(await mails(7)).toEqual([]);
  expect(await env.DB.prepare("SELECT value + 0 AS n FROM verification WHERE id = ?").bind(`limit mails ${anns.actor.user}`).first("n")).toBe(3);
  // A stopped workspace hears nothing.
  await clear("verification");
  await env.DB.prepare("UPDATE workspace SET frozen = 1 WHERE id = ?").bind(anns.actor.workspace).run();
  expect(await heard(8)).toEqual([]);
  await env.DB.prepare("UPDATE workspace SET frozen = NULL").run();
  await env.DB.prepare("UPDATE app SET limits_json = NULL").run();
  await env.DB.prepare("DELETE FROM member WHERE workspace = ? AND user <> ?").bind(anns.actor.workspace, anns.actor.user).run();
});

it("mails the owners of an app once a day that player names were reported, without a player or a name", async () => {
  await clear("usage_day", "ops_alert", "verification");
  const { id, jurisdiction } = (await appIn(env.DB, anns.actor, anns.app))!;
  const object = appObject(env, { id, jurisdiction });
  await object.saveSetup(setup.parse({ names: true, boards: [{ key: "b", title: "B", mode: "best" }] }), room(1e9));
  await object.record({ player: "secret-player", key: "k", at: Date.now(), name: "Zorblax", scores: [{ board: "b", score: 1 }] }, room(1000));
  const { handle } = (await object.places("secret-player"))!;
  /** The one hour of a day in which the apps are asked: 09:00 UTC, when the cron runs at minute 7. */
  const nine = (days: number) => Date.parse(`${dateOf(Date.now() + days * DAY)}T09:07:00Z`);
  const [first, tomorrow] = [nine(0), nine(1)];
  const mails = () => post.sent.filter(({ subject }) => subject.startsWith("Player names in your app"));
  const look = async (time: number) => {
    post.sent = [];
    at(time);
    await watch(env, time);
    return mails();
  };
  mail(true);
  // Nothing was reported.
  await runDurableObjectAlarm(object);
  expect(await look(first)).toEqual([]);
  vi.useRealTimers();
  await object.reportName(handle, "Zorblax", room(1e9));
  await runDurableObjectAlarm(object);
  // Without a sender address nothing is sent, and no app is asked.
  mail(false);
  const asked = vi.spyOn(AppObject.prototype, "reportedNames");
  expect(await look(first)).toEqual([]);
  expect(asked).not.toHaveBeenCalled();
  mail(true);
  // In every other hour of the day no app is asked: each call wakes an object.
  for (const hour of [1, -1, 3, 12]) expect(await look(first + hour * HOUR)).toEqual([]);
  expect(asked).not.toHaveBeenCalled();
  post.fails = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await look(first)).toEqual([]);
  post.fails = false;
  const sent = await look(first);
  expect(sent.map(({ to }) => to)).toEqual([ann.email]);
  expect(sent[0]!.text).toContain("in your app anns-game.");
  expect(`${sent[0]!.subject} ${sent[0]!.text}`).not.toMatch(/Zorblax|secret-player|http/);
  expect(await look(first)).toEqual([]);
  // The next day again, while nobody answered. An answered report is told no more.
  await env.DB.prepare("DELETE FROM verification WHERE identifier LIKE 'names reported %'").run();
  expect(await look(tomorrow)).toHaveLength(1);
  vi.useRealTimers();
  await object.decideName("secret-player", "keep", room(1e9), "Zorblax");
  await env.DB.prepare("DELETE FROM verification WHERE identifier LIKE 'names reported %'").run();
  expect(await look(tomorrow)).toEqual([]);
});

it("shows a person's own workspace, and freezes only that, when they are in others too", async () => {
  // He is an admin in Ann's too.
  await env.DB.prepare("INSERT INTO member VALUES (?, ?, 'admin', 9000000000000)").bind(anns.actor.workspace, bobs.actor.user).run();
  const { body } = await desk<OpsPeople>("/people");
  expect(body.people.find(({ email }) => email === bob.email)).toMatchObject({ workspace: bobs.actor.workspace, apps: 1 });
  expect((await desk<OpsPersonInfo>(`/people/${bobs.actor.user}`)).body.list.map(({ id }) => id)).toEqual([bobs.app]);
  await desk(`/people/${bobs.actor.user}/freeze`, "POST", { frozen: true });
  expect((await all("SELECT id FROM workspace WHERE frozen IS NOT NULL")).map(({ id }) => id)).toEqual([bobs.actor.workspace]);
  await desk(`/people/${bobs.actor.user}/freeze`, "POST", { frozen: false });
  await env.DB.prepare("DELETE FROM member WHERE workspace = ? AND user = ?").bind(anns.actor.workspace, bobs.actor.user).run();
});

it("runs a job by hand, writes down how it went, and sends a failure to the desk", async () => {
  await clear("job_run", "ops_audit", "ops_error", "ops_alert");
  expect((await desk("/jobs/clean/run", "POST", {})).body).toEqual({ ok: true });
  expect(await all("SELECT job, ok, note FROM job_run")).toEqual([{ job: "clean", ok: 1, note: null }]);
  expect(await audited()).toEqual([{ what: "job.run", target: "clean", detail: "started by hand" }]);

  vi.spyOn(console, "error").mockImplementation(() => {});
  await env.DB.exec("ALTER TABLE deleted_player RENAME TO away");
  expect((await desk("/jobs/clean/run", "POST", {})).body).toEqual({ ok: false });
  await env.DB.exec("ALTER TABLE away RENAME TO deleted_player");
  await settle();
  expect(await all("SELECT place FROM ops_error")).toEqual([{ place: "job_failed clean" }]);
  // Without its table for runs a job still runs.
  await env.DB.exec("ALTER TABLE job_run RENAME TO away");
  const ok = await runJob(env, "finish_deletions", Date.now());
  await env.DB.exec("ALTER TABLE away RENAME TO job_run");
  expect(ok).toBe(true);
});

it("reads for each sum only the lines of the days that it asks for", async () => {
  const asks = vi.spyOn(env.DB, "prepare");
  await near(env.DB);
  await limitsOfLevel(env.DB, null);
  await limitsOfLevel(env.DB, { studio: anns.actor.workspace });
  await limitsOfLevel(env.DB, { app: anns.app });
  await reserveNeurons(env.DB, anns.app, 1);
  await reserveNeurons(env.DB, { studio: anns.actor.workspace }, 1);
  await watch(env, Date.now());
  for (const path of ["/overview?days=2", "/usage", "/usage/2026-12-20", "/apps", "/people", "/studios"]) expect((await desk(path)).status, path).toBe(200);
  const queries = new Set(asks.mock.calls.map(([query]) => query).filter((query) => query.includes("usage_day")));
  asks.mockRestore();
  expect(queries.size).toBeGreaterThan(8);
  for (const query of queries) {
    const plan = (await env.DB.prepare(`EXPLAIN QUERY PLAN ${query.replace(/\?\d*/g, "'2026-12-20'")}`).all<{ detail: string }>()).results.map(({ detail }) => detail);
    // The table has a line for each app and day, for 760 days.
    expect(plan.filter((step) => /^SCAN (u|usage_day|today)( |$)/.test(step)), query).toEqual([]);
  }
});

it("opens the audit of a person with the lines that stand on their page", async () => {
  const user = anns.actor.user;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspace (id, name, created) VALUES ('second-of-ann', 'Second', 1)"),
    env.DB.prepare("INSERT INTO member VALUES ('second-of-ann', ?, 'owner', 2)").bind(user),
    ...[user, "second-of-ann", anns.actor.workspace, bobs.actor.workspace].map((workspace) => env.DB.prepare("INSERT INTO trail (workspace, who, what, time) VALUES (?1, 'x', 'test ' || ?1, 9e15)").bind(workspace)),
  ]);
  const { body } = await desk<OpsAudit>(`/audit?person=${user}`);
  expect(new Set(body.lines.filter(({ what }) => what.startsWith("test ")).map(({ what }) => what))).toEqual(new Set([user, "second-of-ann", anns.actor.workspace].map((id) => `test ${id}`)));
  expect(body.lines.slice(0, 5)).toEqual((await desk<OpsPersonInfo>(`/people/${user}`)).body.trail.slice(0, 5));
  await env.DB.batch(["member WHERE workspace", "workspace WHERE id"].map((from) => env.DB.prepare(`DELETE FROM ${from} = 'second-of-ann'`)));
});

it("prices usage as a hand-made example does", async () => {
  // 2 million rows at $1, 1 million requests at $0.15 and $0.30, 3 GB for a month at $0.20.
  expect(cost({ rows_written: 2e6, requests: 1e6, storage: 3e9 }, 30)).toBeCloseTo(2 + 0.15 + 0.3 + 0.6, 10);
  expect(cost({ storage: 3e9 })).toBeCloseTo(0.02, 10);
  // 2,000 million rows read at $0.001, and 1 million GB-seconds at $12.50. An object has 0.128 GB.
  expect(cost({ rows_read: 2e9 })).toBeCloseTo(2, 10);
  expect(cost({ busy_ms: 1e9 / 0.128 })).toBeCloseTo(12.5, 10);

  await clear("usage_day");
  const now = Date.parse("2026-12-20T12:00:00Z");
  at(now - HOUR);
  await owner.signIn(); // A session of that day.
  at(now);
  const line = (app: string, day: string, rows: number, storage: number) => env.DB.prepare("INSERT INTO usage_day VALUES (?, ?, 10, 1000000, 4, 2, '{}', ?, ?, 0, 0, 0)").bind(app, day, rows, storage);
  await env.DB.batch([line(anns.app, "2026-11-30", 9e6, 1e9), line(anns.app, "2026-12-01", 1e6, 1e9), line(anns.app, "2026-12-20", 1e6, 3e9), line(bobs.app, "2026-12-02", 5e6, 0)]);
  const { body } = await desk<OpsUsage>("/usage");
  expect(body.month).toBe("2026-12");
  expect(body.read_on).toBe("2026-12-24");
  expect(body.prices).toContainEqual({ what: "Databases of the apps, rows written", price: "$1 per million" });
  expect(body.prices).toHaveLength(7);
  // Bob wrote the most: 5 rows and 1 request. Ann: 2 rows, 2 requests and 3 GB for 20 of 30 days.
  expect(body.apps.map(({ id }) => id)).toEqual([bobs.app, anns.app]);
  expect(body.apps[0]!.cost_month).toBeCloseTo(5 + 0.45, 8);
  expect(body.apps[1]).toMatchObject({ events_month: 20, requests_month: 2e6, rows_month: 2e6, month_players: 4, storage: 3e9, rows: 1e6 });
  expect(body.apps[1]!.cost_month).toBeCloseTo(2 + 0.9 + 0.4, 8);
  expect(body.total).toBeCloseTo(5.45 + 3.3, 8);

  // One day has each app of that day, with the same cost that the overview adds up.
  await env.DB.prepare("INSERT INTO usage_day VALUES ('gone-app', '2026-12-20', 5, 0, 1, 1, '{\"unknown_board\":3}', 2000000, 0, 0, 0, 0)").run();
  const { body: day } = await desk<OpsUsageDay>("/usage/2026-12-20");
  expect(day).toMatchObject({ day: "2026-12-20", apps: [{ id: "gone-app", name: null, events: 5, refused: 3, players: 1, rows: 2e6 }, { id: anns.app, events: 10, refused: 0, rows: 1e6 }] });
  const { days } = (await desk<OpsOverview>("/overview?days=30")).body;
  expect(day.apps[0]!.cost + day.apps[1]!.cost).toBeCloseTo(days.find((one) => one.day === "2026-12-20")!.cost, 10);
  expect((await desk<OpsUsageDay>("/usage/2026-12-03")).body.apps).toEqual([]);
  // An app that was only read, and kept its object awake, costs money too, on every page.
  await env.DB.prepare("INSERT INTO usage_day VALUES (?, '2026-12-18', 0, 0, 0, 0, '{}', 0, 0, 2000000000, 7812500000, 0)").bind(bobs.app).run();
  expect((await desk<OpsUsageDay>("/usage/2026-12-18")).body.apps[0]!.cost).toBeCloseTo(14.5, 8);
  expect((await desk<OpsUsage>("/usage")).body.apps[0]!.cost_month).toBeCloseTo(5.45 + 14.5, 8);
  expect((await desk<OpsAppInfo>(`/apps/${bobs.app}`)).body.days.find((one) => one.day === "2026-12-18")!.cost).toBeCloseTo(14.5, 8);
  expect((await desk<OpsOverview>("/overview?days=30")).body.days.find((one) => one.day === "2026-12-18")!.cost).toBeCloseTo(14.5, 8);
  expect((await desk("/usage/yesterday")).status).toBe(404);
});

it("keeps the other addresses of a frozen person out, and lifts only what that freeze stopped", async () => {
  const eve = new Person("eve@scoreroost.test");
  const { actor } = await make(eve, "eves-game");
  await owner.signIn(); // The session of the test before is of a fixed day, and ends.
  await env.DB.batch([
    env.DB.prepare("INSERT INTO member VALUES (?, ?, 'admin', 1)").bind(bobs.actor.workspace, actor.user),
    // A second studio of hers, which we stopped by itself.
    env.DB.prepare("INSERT INTO workspace (id, name, created, frozen) VALUES ('stopped', 'Stopped', 1, 5)"),
    env.DB.prepare("INSERT INTO member VALUES ('stopped', ?, 'owner', 2)").bind(actor.user),
  ]);
  const add = async (who: Person, email: string) => (await (await who.post(`/api/people/${bobs.actor.workspace}/members`, { email, role: "admin" })).json<{ error?: string }>()).error;

  await desk(`/people/${actor.user}/freeze`, "POST", { frozen: true });
  expect((await eve.signIn()).error).toBeUndefined(); // Her own account still opens, for the copy and the deletion.
  expect(await add(eve, "alt@scoreroost.test")).toBe("frozen");
  expect(await add(bob, "eve+2@scoreroost.test")).toBe("barred_address");
  expect((await new Person("eve+2@scoreroost.test").signIn({ added: false })).error).toBe("sign_up_closed");
  expect(await all("SELECT id FROM user WHERE email IN ('alt@scoreroost.test', 'eve+2@scoreroost.test')")).toEqual([]);

  // The bar has no end while the freeze lasts.
  expect(await all("SELECT until > 9e15 AS far FROM barred")).toEqual([{ far: 1 }]);
  await desk(`/people/${actor.user}/freeze`, "POST", { frozen: false });
  expect(await all("SELECT w.id, w.frozen FROM workspace w JOIN member m ON m.workspace = w.id WHERE m.user = ? AND m.role = 'owner' ORDER BY w.frozen", actor.user)).toEqual([{ id: actor.workspace, frozen: null }, { id: "stopped", frozen: 5 }]);
  expect(await all("SELECT * FROM barred")).toEqual([]);
  expect(await add(bob, "eve+2@scoreroost.test")).toBeUndefined();
  expect((await new Person("eve+2@scoreroost.test").signIn({ added: false })).error).toBeUndefined();
});

it("lets a person into the copy without a studio, and writes their id and never the address", async () => {
  await owner.signIn();
  await clear("ops_audit", "verification");
  mail(true);
  const email = "guest@scoreroost.test";
  const add = (to: string) => desk<{ sent?: boolean; error?: string }>("/people", "POST", { email: to });
  expect(await add("Guest@ScoreRoost.test")).toEqual({ status: 200, body: { sent: true } });
  const [login] = await all<{ id: string; emailVerified: number }>("SELECT id, emailVerified FROM user WHERE email = ?", email);
  expect(login!.emailVerified).toBe(0);
  expect(await all("SELECT 1 AS n FROM member WHERE user = ?", login!.id)).toEqual([]);
  expect(post.sent.map(({ to, subject }) => [to, subject])).toEqual([[email, "You can sign in to ScoreRoost"]]);
  expect(await audited()).toEqual([{ what: "person.add", target: login!.id, detail: "none to account" }]);
  const listed = async () => (await desk<OpsPeople>("/people/find", "POST", { find: email })).body.people;
  expect(await listed()).toMatchObject([{ email, waits: true, workspace: "", apps: 0 }]);

  // One that is there gets no second login, no mail and no line.
  for (const known of [email, bob.email]) expect((await add(known)).body.error, known).toBe("has_login");
  expect([post.sent.length, (await audited()).length]).toEqual([1, 1]);
  expect((await desk("/people", "POST", { email: "not an address" })).status).toBe(400);
  expect((await desk("/people", "POST", { email: "x@scoreroost.test", role: "admin" })).status).toBe(400);

  const guest = new Person(email, false);
  await guest.signIn({ added: false });
  expect((await guest.open("/api/me")).status).toBe(200);
  expect(await listed()).toMatchObject([{ waits: false }]);
  await clear("ops_audit");
});

it("writes a line for a test mail, without the address or the code", async () => {
  await owner.signIn();
  mail(true);
  await clear("ops_audit");
  expect((await desk("/mail/test", "POST", { to: "inbox@scoreroost.test" })).status).toBe(200);
  post.fails = true;
  expect((await desk("/mail/test", "POST", {})).status).toBe(200);
  // The line is the whole of it: no address, and no code.
  expect(await audited()).toEqual(["sent", "failed"].map((detail) => ({ what: "mail.test", target: null, detail })));
  mail(false);
  expect((await desk("/mail/test", "POST", {})).status).toBe(409); // Nothing was tried.
  expect(await audited()).toHaveLength(2);
  await clear("ops_setting");
});

it("finds a developer by email or user id, and an app by the start of one of its keys", async () => {
  await owner.signIn();
  const find = async (text: string) => (await desk<OpsPeople>("/people/find", "POST", { find: text })).body.people.map(({ email }) => email);
  expect(await find("ANN@score")).toEqual([ann.email]);
  expect(await find(bobs.actor.user)).toEqual([bob.email]);
  expect(await find(bobs.actor.user.slice(0, -1))).toEqual([]); // The whole id only.
  expect([await find("%"), await find("a_n")]).toEqual([[], []]);
  expect((await desk("/people/find", "POST", { find: " " })).status).toBe(400);
  expect((await ann.post("/api/ops/people/find", { find: "bob" })).status).toBe(404);

  await env.DB.prepare("INSERT INTO public_key (key, app, name, origins_json, created) VALUES (?, ?, 'web', '[]', 1)").bind(`sr_pk_${"Qz".repeat(16)}`, bobs.app).run();
  await env.DB.prepare("UPDATE api_key SET revoked = 1 WHERE app = ?").bind(bobs.app).run(); // A stopped key is found too.
  const keyed = async (key: string) => (await desk<OpsApps>(`/apps?key=${key}`)).body.apps.map(({ id }) => id);
  expect(await keyed(bobs.prefix)).toEqual([bobs.app]);
  expect(await keyed("sr_pk_QzQz")).toEqual([bobs.app]);
  expect(await keyed("sr_pk_zQ")).toEqual([]); // From the start only.
  expect([await keyed("sr_sk_%25"), await keyed("%25")]).toEqual([[], []]);
  expect((await desk(`/apps?key=${"sr_sk_".padEnd(49, "x")}`)).status).toBe(400); // No whole secret key.
});

it("marks an app whose writes jumped, on the overview and the cost table, and wakes no app for it", async () => {
  await owner.signIn();
  await clear("usage_day");
  const now = Date.now();
  const usage = (app: string, ago: number, rows: number) => env.DB.prepare("INSERT INTO usage_day VALUES (?, ?, 1, 0, 0, 0, '{}', ?, 0, 0, 0, 0)").bind(app, dateOf(now - ago * DAY), rows);
  await env.DB.batch([anns.app, bobs.app].flatMap((app) => [1, 2, 3, 4, 5, 6, 7].map((ago) => usage(app, ago, 40_000))));
  await env.DB.batch([usage(anns.app, 0, 200_000), usage(bobs.app, 0, 150_000)]); // Five times a usual day, and not.
  const woke = vi.spyOn(env.APPS, "getByName");
  const { needs } = (await desk<OpsOverview>("/overview")).body;
  expect(needs.filter(({ kind }) => kind === "jump")).toEqual([{ kind: "jump", text: "anns-game wrote 200,000 rows today, far more than on its usual day.", to: `/ops/apps/${anns.app}`, since: Date.parse(dateOf(now)) }]);
  const marks = Object.fromEntries((await desk<OpsUsage>("/usage")).body.apps.map(({ id, jump }) => [id, jump]));
  expect([marks[anns.app], marks[bobs.app]]).toEqual([true, false]);
  expect(woke).not.toHaveBeenCalled();
  await desk(`/apps/${anns.app}`); // The one page that asks an app, so the watch above can see it.
  expect(woke).toHaveBeenCalled();
});
