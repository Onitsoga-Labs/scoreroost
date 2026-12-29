/// <reference types="vite/types/importMeta.d.ts" />
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { actionsOf, clashesOf, fitsThen, fromCondition, fromEffect, named, namesIn, toCondition, toEffect, withKeys, wrongSide } from "../src/setup-form";
import { AppObject, appObject } from "../worker/app-object";
import { restorePart } from "../worker/app-object/export";
import { retention } from "../worker/app-object/retention";
import { opensUp } from "../worker/apps";
import { may, type Right, type Role } from "../worker/gate";
import { runJob } from "../worker/jobs";
import { pages } from "../worker/pages";
import { REASONS } from "../worker/reasons";
import { type Condition, condition } from "../worker/schemas";
import { TEMPLATES } from "../worker/templates";
import { Agent, Person, SITE, countingLimit, forgetKeys, worker } from "./agent";
import { limitRows, room } from "./room";
import { turns } from "./wait";

const ann = new Person("ann@scoreroost.test");
const bob = new Person("bob@scoreroost.test");
const studio = new Map<Person, string>(); // The one that each of them owns.

beforeAll(async () => {
  for (const person of [ann, bob]) {
    await person.signIn();
    studio.set(person, (await api(person, "GET", "")).body.workspaces[0].id);
  }
});
// One person makes the calls of a whole file here, in less than a minute. The count itself is in limits.test.ts.
beforeEach(() => void countingLimit("LIMIT_MCP", Infinity));
afterEach(() => vi.restoreAllMocks());

/** One call of a page. */
async function api(who: Person, method: string, path: string, body?: unknown) {
  const res = await who.open(`/api/apps${path}`, {
    method,
    headers: { Origin: SITE, "Content-Type": "application/json", "Sec-Fetch-Mode": "cors" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, body: (res.headers.get("Content-Type")?.startsWith("application/json") ? JSON.parse(text) : undefined) as any };
}

const newKey = () => {
  const key = `sr_sk_${randomBytes(32).toString("base64url")}`;
  return { key, prefix: key.slice(0, 12), hash: createHash("sha256").update(key).digest("hex") };
};
const v1 = (key: string, method: string, path: string, body?: object, headers: Record<string, string> = {}) =>
  worker(`${SITE}/v1${path}`, { method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...headers }, body: body && JSON.stringify(body) });
const now = () => new Date().toISOString();
const today = () => now().slice(0, 10);
const object = (id: string) => appObject(env, { id, jurisdiction: "eu" });
const count = async (query: string, ...values: unknown[]) => (await env.DB.prepare(`SELECT count(*) AS n FROM ${query}`).bind(...values).first<number>("n"))!;

const BOARDS = [
  { key: "daily", title: "Daily", mode: "first", period: "day", closes_after: 3600, segment: true },
  { key: "best", title: "Best", mode: "best", list_from: 5, buckets: true },
];

/** Makes an app in the studio of this person. */
const make = (who: Person, name: string) => api(who, "POST", "", { name, workspace: studio.get(who) });

/** An app with a key, two boards and, when asked, a few players. */
async function newApp(who: Person, name: string, play = true) {
  await env.DB.prepare("DELETE FROM verification WHERE identifier LIKE 'apps:%'").run(); // A full day of new apps.
  await env.DB.prepare("DELETE FROM spend_day").run(); // What the apps used that a test before deleted: one has a made-up day at half of the copy's limit.
  const id = (await make(who, name)).body.id as string;
  const key = newKey();
  expect((await api(who, "POST", `/${id}/keys`, { name: "server", prefix: key.prefix, hash: key.hash })).status).toBe(200);
  expect((await api(who, "POST", `/${id}/boards`, { boards: BOARDS })).body.saved).toBe(true);
  if (play) {
    for (const [player, score] of [["player-one", 7], ["player-two", 3]] as const) {
      const res = await v1(key.key, "POST", "/events", { player, occurred_at: now(), segment: "PT", look: { avatar: 1 }, scores: [{ board: "daily", score }, { board: "best", score }] }, { "Idempotency-Key": player });
      expect(res.status).toBe(200);
    }
  }
  return { id, ...key };
}

/** Takes an app away again, because a studio has 3 at most. */
const drop = async (who: Person, id: string) => {
  const { name } = (await api(who, "GET", `/${id}`)).body;
  expect((await api(who, "DELETE", `/${id}`, { name })).body).toEqual({ deleted: true });
};

/** Every route under one app, with the right that it needs. A test below fails for a route that is not here. */
const ROUTES: [method: string, path: string, right: Right, body?: object][] = [
  ["GET", "/:app", "read"],
  ["PATCH", "/:app", "manage", { name: "Taken over" }],
  ["DELETE", "/:app", "own", { name: "Mine" }],
  ["GET", "/:app/limits", "read"],
  ["PUT", "/:app/limits", "manage", { limits: { rows_written: 1_000_000 } }],
  ["POST", "/:app/boards", "boards", { boards: BOARDS }],
  ["GET", "/:app/boards/:board/top", "read"],
  ["POST", "/:app/boards/:board/find", "read", { player: "player-one" }],
  ["GET", "/:app/boards/:board/periods", "read"],
  ["GET", "/:app/boards/:board/buckets", "read"],
  ["GET", "/:app/boards/:board/csv", "clear"],
  ["GET", "/:app/boards/:board/teams", "read"],
  ["GET", "/:app/boards/:board/unusual", "read"],
  ["POST", "/:app/boards/:board/unusual/fine", "manage", { player: "player-one", period: null }],
  ["GET", "/:app/boards/:board/waiting", "read"],
  ["POST", "/:app/waiting", "manage", { id: "AAAAAAAAAAAAAAAA", ok: true }],
  ["GET", "/:app/teams", "read"],
  ["POST", "/:app/teams/find", "read", { team: "foxes" }],
  ["POST", "/:app/teams/name", "manage", { team: "foxes", decision: "stop" }],
  ["GET", "/:app/players", "read"],
  ["POST", "/:app/players/find", "read", { player: "player-one" }],
  ["POST", "/:app/players/copy", "clear", { player: "player-one" }],
  // Rooms. The word :room is no id of one, so each of these stops there for whoever may.
  ["GET", "/:app/rooms", "read"],
  ["GET", "/:app/rooms/:room", "read"],
  ["POST", "/:app/rooms/:room/result", "manage", { void: true }],
  ["POST", "/:app/rooms/:room/close", "clear", {}],
  ["GET", "/:app/tournaments", "read"],
  ["GET", "/:app/tournaments/:id", "read"],
  ["GET", "/:app/tournaments/:id/rooms", "read"],
  ["POST", "/:app/tournaments/:id/cancel", "clear", {}],
  ["POST", "/:app/tournaments/:id/fix", "manage", { match: "1-1", winner: "u_1", reason: "result" }],
  ["POST", "/:app/tournaments/:id/remove", "clear", { player: "u_1" }],
  ["POST", "/:app/players/tournaments", "read", { player: "u_1" }],
  ["POST", "/:app/players/ratings", "read", { player: "player-one" }],
  ["POST", "/:app/players/rating", "manage", { player: "player-one", ladder: "ranked" }],
  ["POST", "/:app/players/delete", "clear", { player: "player-one" }],
  ["POST", "/:app/players/end-secrets", "clear", { player: "player-one" }],
  ["GET", "/:app/keys/use", "read"],
  ["POST", "/:app/players/remove-entry", "clear", { player: "player-one", board: "best" }],
  ["GET", "/:app/events", "read"],
  ["POST", "/:app/players/progress", "read", { player: "player-one" }],
  ["POST", "/:app/players/league", "read", { player: "player-one", league: "weekly" }],
  ["POST", "/:app/players/hidden", "manage", { player: "player-one", from: "everyone" }],
  ["POST", "/:app/players/restricted", "clear", { player: "player-one", on: true }],
  ["POST", "/:app/players/move-code", "manage", { player: "player-one", kind: "recovery" }],
  ["POST", "/:app/players/points", "manage", { player: "player-one", key: "k-1", currency: "coins", amount: 5, reason: "support" }],
  ["POST", "/:app/players/counters", "manage", { player: "player-one", key: "k-2", counter: "energy", add: 1 }],
  ["POST", "/:app/players/history", "read", { player: "player-one", currency: "coins" }],
  ["POST", "/:app/players/streaks", "manage", { player: "player-one", key: "k-3", streak: "days", run: 9 }],
  ["POST", "/:app/players/give-goal", "manage", { player: "player-one", key: "k-4", goal: "first-puzzle" }],
  ["POST", "/:app/players/remove-goal", "manage", { player: "player-one", goal: "first-puzzle" }],
  ["GET", "/:app/names/check", "read"],
  ["POST", "/:app/names/check", "manage", {}],
  ["POST", "/:app/checks/try", "manage", { part: "names", text: "Wrenna" }],
  ["GET", "/:app/players/reported", "read"],
  ["GET", "/:app/players/refused", "read"],
  ["POST", "/:app/players/name", "manage", { player: "player-one", decision: "stop" }],
  ["POST", "/:app/players/keep-name", "manage", { player: "player-one", name: "Kestrel", on: false }],
  ["POST", "/:app/players/remove-made", "clear", { from: "2026-01-01T00:00:00Z", to: "2030-01-01T00:00:00Z", check: false }],
  ["GET", "/:app/feedback", "messages"],
  ["POST", "/:app/feedback/done", "boards", { id: "a".repeat(16), done: true }],
  ["POST", "/:app/feedback/delete", "clear", { id: "a".repeat(16) }],
  ["POST", "/:app/feedback/answer", "boards", { id: "a".repeat(16), text: "Thanks." }],
  ["GET", "/:app/messages", "read"],
  ["POST", "/:app/messages", "manage", { key: "k-5", send: { players: ["player-one"], message: { title: "Hello", text: "Hi." } } }],
  ["POST", "/:app/news", "boards", { news: { message: { title: "Hello", text: "Hi." }, ends: new Date(Date.now() + 86_400_000).toISOString() } }],
  ["POST", "/:app/news/save", "boards", { news: { message: { title: "Hello", text: "Hi." }, ends: new Date(Date.now() + 86_400_000).toISOString() } }],
  ["POST", "/:app/news/delete", "boards", { id: 1 }],
  ["GET", "/:app/push", "read"],
  ["GET", "/:app/push/reach", "boards"],
  ["POST", "/:app/push/test", "manage", { player: "player-one" }],
  ["GET", "/:app/crashes", "read"],
  ["GET", "/:app/crashes/:crash", "read"],
  ["POST", "/:app/crashes/mark", "boards", { crash: "other", as: { state: "open" } }],
  ["POST", "/:app/crashes/delete", "clear", { once: true }],
  ["GET", "/:app/experiments", "read"],
  ["POST", "/:app/players/experiments", "read", { player: "player-one" }],
  ["POST", "/:app/players/feedback", "manage", { player: "player-one", stop: true }],
  ["POST", "/:app/players/saves/delete", "clear", { player: "player-one", slot: "main" }],
  ["POST", "/:app/saves/delete", "clear", {}],
  // A member may do less while games may use items: test/items-api.test.ts.
  ["GET", "/:app/items", "read"],
  ["POST", "/:app/players/items", "read", { player: "player-one" }],
  ["POST", "/:app/players/items/log", "read", { player: "player-one" }],
  ["POST", "/:app/players/items/change", "boards", { player: "player-one", key: "k-5", item: "hat", amount: 1, reason: "support" }],
  ["GET", "/:app/gift-codes", "read"],
  ["PUT", "/:app/gift-codes/:batch", "boards", { title: "Launch", gives: [{ item: "hat", amount: 1 }], ends: "2030-01-01T00:00:00Z" }],
  ["POST", "/:app/gift-codes/:batch/codes", "manage", { count: 1, key: "k-6" }],
  ["DELETE", "/:app/gift-codes/:batch", "clear"],
  ["GET", "/:app/social", "read"],
  ["POST", "/:app/players/social", "read", { player: "player-one" }],
  ["POST", "/:app/players/links", "clear", { player: "player-one" }],
  ["POST", "/:app/players/groups", "clear", { player: "player-one" }],
  ["GET", "/:app/creations/counts", "read"],
  ["GET", "/:app/creations", "messages"],
  ["GET", "/:app/creations/:code", "messages"],
  ["POST", "/:app/creations/decide", "boards", { code: "AAAAAAAA", version: 1, changed_at: "2026-01-01T00:00:00Z", decision: "keep" }],
  ["POST", "/:app/creations/delete", "clear", { code: "AAAAAAAA" }],
  ["POST", "/:app/players/creations", "manage", { player: "player-one", stop: true }],
  ["GET", "/:app/stats", "read"],
  ["GET", "/:app/stats/csv", "read"],
  ["GET", "/:app/steam", "read"],
  ["PUT", "/:app/steam", "manage", {}],
  ["DELETE", "/:app/steam", "clear"],
  ["POST", "/:app/steam/again", "manage"],
  ["GET", "/:app/steam/leaderboards", "manage"],
  ["GET", "/:app/events/csv", "clear"],
  ["POST", "/:app/counters", "manage", { counter: "pot", set: 5 }],
  ["GET", "/:app/segments", "read"],
  ["POST", "/:app/segments/count", "boards", {}],
  ["GET", "/:app/segments/:segment/players", "clear"],
  ["POST", "/:app/segments/:segment/find", "clear", { player: "player-one" }],
  ["GET", "/:app/segments/:segment/csv", "clear"],
  ["GET", "/:app/setup", "read"],
  ["GET", "/:app/purchases", "read"],
  ["GET", "/:app/items/owners", "read"],
  ["POST", "/:app/players/gift-codes", "read", { player: "player-one" }],
  ["POST", "/:app/players/purchases", "read", { player: "player-one" }],
  ["POST", "/:app/setup", "boards", { currencies: [{ key: "coins", title: "Taken over" }] }],
  ["POST", "/:app/simulate", "boards", { days: 1, players: [{ name: "casual", plays: 100, actions: [{ name: "puzzle" }] }] }],
  ["POST", "/:app/play", "boards", { steps: [{ do: "puzzle" }] }],
  ["GET", "/:app/signing-keys", "read"],
  ["POST", "/:app/signing-keys", "manage", {}],
  ["POST", "/:app/signing-keys/show", "clear", { version: 1 }],
  ["POST", "/:app/signing-keys/end", "clear", { version: 1 }],
  ["GET", "/:app/webhooks", "read"],
  ["POST", "/:app/webhooks", "manage", { url: "https://hooks.other.example/in", events: ["level.up"] }],
  ["POST", "/:app/webhooks/secret", "clear", { id: "A".repeat(16) }],
  ["POST", "/:app/webhooks/new-secret", "manage", { id: "A".repeat(16) }],
  ["POST", "/:app/webhooks/remove", "clear", { id: "A".repeat(16) }],
  ["POST", "/:app/webhooks/message", "clear", { number: 1 }],
  ["POST", "/:app/webhooks/send-again", "manage", { number: 1 }],
  ["POST", "/:app/webhooks/test", "manage", { id: "A".repeat(16) }],
  ["POST", "/:app/test", "manage", { test: true }],
  // test/rules-module-api.test.ts sends the file.
  ["GET", "/:app/rules-module", "read"],
  ["PUT", "/:app/rules-module", "manage", {}],
  ["DELETE", "/:app/rules-module", "clear"],
  ["GET", "/:app/module-rooms", "read"],
  ["POST", "/:app/clock", "boards", { forward_minutes: 60 }],
  ["POST", "/:app/clock/reset", "manage", { reset: true }],
  ["POST", "/:app/keys", "manage", { name: "other", prefix: "sr_sk_AAAAAA", hash: "a".repeat(64) }],
  ["POST", "/:app/keys/rotate", "manage", { name: "server", prefix: "sr_sk_AAAAAA", new_prefix: "sr_sk_BBBBBB", hash: "c".repeat(64), overlap: false }],
  ["POST", "/:app/keys/revoke", "clear", { name: "server", prefix: "sr_sk_AAAAAA" }],
  ["GET", "/:app/public-keys", "read"],
  ["POST", "/:app/public-keys", "manage", { name: "website", origins: [] }],
  ["PATCH", "/:app/public-keys", "manage", { key: `sr_pk_${"A".repeat(32)}`, name: "other" }],
  ["POST", "/:app/public-keys/revoke", "clear", { key: `sr_pk_${"A".repeat(32)}` }],
  ["GET", "/:app/export", "clear"],
  // The directory is off here, so whoever may write hears that. test/directory.test.ts has the rest.
  ["GET", "/:app/listing", "read"],
  ["GET", "/:app/player-accounts", "clear"],
  ["POST", "/:app/player-accounts/preview", "clear", { page: { ways: [] }, screen: "first" }],
  ["GET", "/:app/profile", "read"],
  ["PUT", "/:app/profile", "manage", { type: "game", name: "A game" }],
  ["POST", "/:app/profile/screenshots/wide", "manage", {}],
  ["POST", "/:app/profile/screenshots/tall", "manage", {}],
  ["PUT", "/:app/profile/screenshots", "manage", { screenshots: [] }],
  ["GET", "/:app/profile/screenshots/:id", "read"],
  ["DELETE", "/:app/profile/screenshots/:id", "clear"],
  ["POST", "/:app/listing/prove", "manage", {}],
  ["POST", "/:app/listing/ask", "manage", {}],
  ["DELETE", "/:app/listing", "clear", {}],
  // test/pictures.test.ts sends the files.
  ["POST", "/:app/pictures/icon", "boards", {}],
  ["POST", "/:app/pictures/banner", "boards", {}],
  ["PUT", "/:app/banner", "manage", { banner: "picture:AAAAAAAAAAAAAAAA" }],
  ["DELETE", "/:app/banner", "clear"],
  ["POST", "/:app/logo", "manage", {}],
  ["DELETE", "/:app/logo", "clear", {}],
];
const at = (path: string, app: string) => path.replace(":app", app).replace(":board", "best").replace(":crash", "other");

describe("who may reach an app", () => {
  it("lists every route of the pages in this file", () => {
    const real = pages.routes.filter(({ method, path }) => method !== "ALL" && path !== "/").map(({ method, path }) => `${method} ${path}`);
    expect([...new Set(real)].sort()).toEqual(ROUTES.map(([method, path]) => `${method} ${path}`).sort());
  });

  it("answers 404 on every route for another person's app, as for one that is not there, and changes nothing", async () => {
    const app = await newApp(ann, "Mine");
    const before = (await api(ann, "GET", `/${app.id}`)).body;
    for (const id of [app.id, "AAAAAAAAAAAAAAAA"]) {
      for (const [method, path, , body] of ROUTES) {
        const res = await api(bob, method, at(path, id), body);
        expect([res.status, res.body], `${method} ${path}`).toEqual([404, { error: "no_app", message: REASONS.no_app }]);
      }
    }
    expect((await api(bob, "GET", "")).body).toEqual({ apps: [], workspaces: [{ id: studio.get(bob), name: "My studio", logo: null, role: "owner", state: "active", state_until: null, frozen: false, may: { boards: true, manage: true, clear: true, messages: true, own: true }, most: 100, room: 100, owned: true, offer: null, viewer_messages: false }] });
    expect((await api(ann, "GET", `/${app.id}`)).body).toMatchObject({ name: before.name, boards: before.boards, keys: before.keys });
    expect((await api(ann, "POST", `/${app.id}/players/find`, { player: "player-one" })).status).toBe(200);
    await drop(ann, app.id);
  });

  it("lets each role do what the one list says, and nothing more", async () => {
    const app = await newApp(ann, "Roles");
    const { workspace } = (await api(ann, "GET", `/${app.id}`)).body;
    expect(workspace).toEqual({ id: expect.any(String), name: "My studio" });
    // Bob owns his own studio all the time. In Ann's he has only the role that he has there.
    const role = (name: Role) => env.DB.prepare("INSERT INTO member SELECT ?, id, ?, ? FROM user WHERE email = ? ON CONFLICT DO UPDATE SET role = excluded.role").bind(workspace.id, name, Date.now(), bob.email).run();
    for (const name of ["viewer", "member", "admin"] as const) {
      await role(name);
      // An empty body: whoever may, hears that it does not fit, and nothing changes.
      for (const [method, path, right] of ROUTES) {
        const res = await api(bob, method, at(path, app.id), method === "GET" ? undefined : {});
        expect(res.status === 403, `${name} ${method} ${path} ${res.status}`).toBe(!may(name, right, "active"));
        if (res.status === 403) expect(res.body.error).toBe("not_allowed");
        // A listing has its own refusals: the directory is not open, or there is none to remove. A picture takes a file only. This board has no teams. The check of names takes nothing, and names are off here. A module is a file that has to work. No Steam app is connected, and creations are off. No crash is there.
        else expect(path === "/:app/names/check" || path === "/:app/rules-module" ? [200, 422] : path.startsWith("/:app/steam/") ? [409] : path.startsWith("/:app/creations") && !path.endsWith("/counts") ? [400, 409] : path.startsWith("/:app/listing") || path.includes("/pictures/") || path.includes("/screenshots") || path.endsWith("/:crash") || path === "/:app/banner" || path === "/:app/boards/:board/teams" ? [200, 400, 404, 422] : [200, 400]).toContain(res.status);
      }
      expect((await api(bob, "POST", "", { name: "Roles", workspace: workspace.id })).status).toBe(may(name, "manage", "active") ? 200 : 403);
      const rights = { boards: may(name, "boards", "active"), manage: may(name, "manage", "active"), clear: may(name, "clear", "active"), messages: may(name, "messages", "active"), own: may(name, "own", "active") };
      expect((await api(bob, "GET", `/${app.id}`)).body).toMatchObject({ workspace: { id: workspace.id }, may: rights });
      const list = (await api(bob, "GET", "")).body;
      expect(list.apps).toMatchObject([{ id: app.id, workspace: workspace.id }]);
      expect(list.workspaces).toMatchObject([{ role: "owner", room: 100 }, { id: workspace.id, role: name, may: rights, room: 99 }]);
    }
    // The trail names the workspace of the app, not his own.
    await role("admin");
    await api(bob, "PATCH", `/${app.id}`, { name: "Roles" });
    expect(await count("trail JOIN user ON user.id = who WHERE app = ? AND what = 'app.change' AND email = ? AND workspace = ?", app.id, bob.email, workspace.id)).toBe(1);
    await env.DB.prepare("DELETE FROM member WHERE workspace = ? AND user = (SELECT id FROM user WHERE email = ?)").bind(workspace.id, bob.email).run();
    expect((await api(bob, "GET", `/${app.id}`)).status).toBe(404);
    await drop(ann, app.id);
  });

  it("leaves reading and taking away in a studio that closes, and only reading in a state that we do not know", async () => {
    const app = await newApp(ann, "Closing");
    const state = (name: string) => env.DB.prepare("UPDATE workspace SET state = ? WHERE id = ?").bind(name, studio.get(ann)).run();
    for (const name of ["closing", "nonsense"]) {
      await state(name);
      for (const [method, path, right] of ROUTES) {
        const res = await api(ann, method, at(path, app.id), method === "GET" ? undefined : {});
        const open = right === "read" || (name === "closing" && (right === "clear" || right === "messages" || right === "own"));
        expect(res.body?.error === "studio_closing", `${name} ${method} ${path} ${res.status}`).toBe(!open);
      }
      expect((await api(ann, "GET", "")).body.workspaces).toMatchObject([{ state: name, room: 0, most: 100 }]);
      expect((await make(ann, "One more")).body.error, name).toBe("studio_closing");
    }
    await state("active");
    await drop(ann, app.id);
  });

  it("wants a sign-in and our own Origin", async () => {
    expect((await worker(`${SITE}/api/apps`)).status).toBe(401);
    const res = await ann.open("/api/apps", { method: "POST", body: JSON.stringify({ name: "x" }), headers: { "Content-Type": "application/json", Origin: "https://evil.test", "Sec-Fetch-Mode": "cors" } });
    expect(res.status).toBe(403);
  });
});

describe("apps", () => {
  it("creates no more than the desk allows the studio, and shows what each did today", async () => {
    const allow = (json: string | null) => env.DB.prepare("UPDATE workspace SET limits_json = ? WHERE id = ?").bind(json, studio.get(ann)).run();
    await allow('{"apps":3}');
    const app = await newApp(ann, "Puzzle");
    expect((await make(ann, " Puzzle ")).body).toEqual({ id: app.id });
    const workspace = studio.get(ann);
    // The studio is always named: there is no default.
    for (const bad of [{}, { name: "x" }, { name: "", workspace }, { name: "x".repeat(61), workspace }, { name: "x", workspace, other: "other" }, "not json"]) expect((await api(ann, "POST", "", bad)).body.error).toBe("bad_request");
    // A studio that she is not in, and one that does not exist.
    const bobs = (await api(bob, "GET", "")).body.workspaces[0].id;
    for (const workspace of [bobs, "other"]) expect((await api(ann, "POST", "", { name: "x", workspace })).body.error).toBe("no_workspace");
    expect((await api(bob, "GET", "")).body.apps).toEqual([]);
    const two = (await make(ann, "Two")).body.id;
    const three = (await make(ann, "Three")).body.id;
    expect((await make(ann, "Four")).body.error).toBe("too_many_apps");

    await v1(app.key, "POST", "/events", { player: "p3", occurred_at: now(), scores: [{ board: "nope", score: 1 }] }, { "Idempotency-Key": "bad" });
    const list = (await api(ann, "GET", "")).body;
    expect(list.workspaces[0].most).toBe(3);
    expect(list.workspaces[0].room).toBe(0);
    expect(list.apps[0]).toEqual({ id: app.id, name: "Puzzle", logo: null, workspace: list.workspaces[0].id, status: "live", boards: 2, keys: 1, events: 3, used: null, players: 2, refused: 1, last_event_at: expect.any(String) });
    expect(list.apps[1]).toMatchObject({ id: two, boards: 0, keys: 0, events: 0, players: 0, last_event_at: null });

    const info = (await api(ann, "GET", `/${app.id}`)).body;
    expect(info).toMatchObject({
      id: app.id,
      name: "Puzzle",
      status: "live",
      today: { events: 3, used: null, players: 2, refused: { unknown_board: 1 } },
      month_players: 2,
      days: [{ day: today(), events: 3, players: 2, refused: 1 }],
      last_event_at: expect.any(String),
    });
    expect(info.boards[1]).toMatchObject({ key: "best", title: "Best", locked: true, mode: "best", list_from: 5, reads: expect.stringContaining("Their best score counts") });
    expect(info.keys).toEqual([{ name: "server", prefix: app.prefix, kind: "full", created: expect.any(Number), last_used: expect.any(Number), revoked: null, works: true, made_by: ann.email }]);
    expect(JSON.stringify(info)).not.toContain(app.hash);
    for (const id of [app.id, two, three]) await drop(ann, id);
    await allow(null);
  });

  it("renames an app, with a line in the trail", async () => {
    const app = await newApp(ann, "Old name", false);
    const other = (await make(ann, "Other")).body.id;
    const changes = () => count("trail WHERE app = ? AND what = 'app.change'", app.id);
    for (const bad of [{ daily_budget: 1000 }, {}, { status: "live" }, { name: " " }]) expect((await api(ann, "PATCH", `/${app.id}`, bad)).body.error, JSON.stringify(bad)).toBe("bad_request");
    expect((await api(ann, "PATCH", `/${app.id}`, { name: "Other" })).body.error).toBe("name_taken");
    expect(await changes()).toBe(0);
    expect((await api(ann, "PATCH", `/${app.id}`, { name: "New name" })).body).toEqual({ id: app.id, name: "New name" });
    expect(await changes()).toBe(1);
    // Its key goes on, and opens the same app.
    const boards = await v1(app.key, "GET", "/boards");
    expect([boards.status, (await boards.json<{ boards: { key: string }[] }>()).boards.map(({ key }) => key)]).toEqual([200, ["daily", "best"]]);
    expect((await api(ann, "GET", `/${app.id}`)).body).toMatchObject({ id: app.id, name: "New name", keys: [{ prefix: app.prefix, last_used: expect.any(Number) }] });
    expect((await api(ann, "PATCH", `/${app.id}`, "x".repeat(5000))).body.error).toBe("too_large");
    for (const id of [app.id, other]) await drop(ann, id);
  });

  it("says who made each key to who may manage it, while that person is in the studio", async () => {
    const app = await newApp(ann, "Makers", false);
    const workspace = studio.get(ann)!;
    const role = (name: Role) => env.DB.prepare("INSERT INTO member SELECT ?, id, ?, ? FROM user WHERE email = ? ON CONFLICT DO UPDATE SET role = excluded.role").bind(workspace, name, Date.now(), bob.email).run();
    const makers = async (who: Person) => (await api(who, "GET", `/${app.id}`)).body.keys.map(({ name, made_by }: { name: string; made_by?: string }) => [name, made_by]);
    await role("admin");
    const his = newKey();
    expect((await api(bob, "POST", `/${app.id}/keys`, { name: "his", prefix: his.prefix, hash: his.hash })).status).toBe(200);
    const both = [["server", ann.email], ["his", bob.email]];
    expect([await makers(ann), await makers(bob)]).toEqual([both, both]);
    for (const name of ["member", "viewer"] as const) {
      await role(name);
      expect(await makers(bob), name).toEqual([["server", undefined], ["his", undefined]]);
    }
    await env.DB.prepare("DELETE FROM member WHERE workspace = ? AND user = (SELECT id FROM user WHERE email = ?)").bind(workspace, bob.email).run();
    expect(await makers(ann)).toEqual([["server", ann.email], ["his", undefined]]);
    await drop(ann, app.id);
  });

  it("tells whoever changed or stopped a key, once, without the key", async () => {
    const app = await newApp(ann, "Mails", false);
    const mails: { to: string; subject: string; text: string }[] = [];
    const before = { MAIL_FROM: env.MAIL_FROM, EMAIL: env.EMAIL };
    Object.assign(env, { MAIL_FROM: "sign-in@scoreroost.test", EMAIL: { send: async (mail: (typeof mails)[number]) => void mails.push(mail) } });
    try {
      await env.DB.prepare("DELETE FROM verification WHERE identifier LIKE 'notice:%'").run();
      const next = newKey();
      const change = { name: "server", prefix: app.prefix, new_prefix: next.prefix, hash: next.hash, overlap: false };
      const rotated = [ann.email, "A secret key of your app was changed"];
      const stopped = [ann.email, "A secret key of your app was stopped"];
      const told = () => mails.map(({ to, subject }) => [to, subject]);
      expect((await api(ann, "POST", `/${app.id}/keys/rotate`, change)).status).toBe(200);
      await vi.waitFor(() => expect(told()).toEqual([rotated]));
      expect((await api(ann, "POST", `/${app.id}/keys/rotate`, change)).status).toBe(200); // The same call again, after a lost answer.
      const stop = { name: "server", prefix: next.prefix };
      expect((await api(ann, "POST", `/${app.id}/keys/revoke`, stop)).status).toBe(200);
      await vi.waitFor(() => expect(told()).toEqual([rotated, stopped]));
      expect((await api(ann, "POST", `/${app.id}/keys/revoke`, stop)).body.error).toBe("no_key");
      await turns(100);
      expect(told()).toEqual([rotated, stopped]);
      for (const { text } of mails) expect(text).not.toMatch(/https?:|sr_sk_/);
    } finally {
      Object.assign(env, before);
    }
    await drop(ann, app.id);
  });

  it("tells whoever added a webhook or moved it to another address, by our pages or by an agent, without the address", async () => {
    const app = await newApp(ann, "Hooks", false);
    const agent = new Agent();
    const mails: { to: string; subject: string; text: string }[] = [];
    const before = { MAIL_FROM: env.MAIL_FROM, EMAIL: env.EMAIL };
    await agent.ask(ann);
    await turns(100); // The mail about the agent.
    Object.assign(env, { MAIL_FROM: "sign-in@scoreroost.test", EMAIL: { send: async (mail: (typeof mails)[number]) => void mails.push(mail) } });
    try {
      await env.DB.prepare("DELETE FROM verification WHERE identifier LIKE 'notice:%'").run();
      const hook = { url: "https://game.example/in", events: ["goal.done"] };
      const told = [ann.email, "A webhook of your app has a new address"];
      const made = await api(ann, "POST", `/${app.id}/webhooks`, hook);
      expect(made.status).toBe(200);
      expect(made.body).not.toHaveProperty("moved");
      await vi.waitFor(() => expect(mails).toHaveLength(1));
      // The same address again, with other messages: nothing goes anywhere new.
      expect((await api(ann, "POST", `/${app.id}/webhooks`, { ...hook, events: ["level.up"] })).status).toBe(200);
      expect((await agent.use("save_webhook", { app: app.id, ...hook })).isError).toBe(false);
      await turns(100);
      expect(mails).toHaveLength(1);
      expect((await agent.use("save_webhook", { app: app.id, id: made.body.id, ...hook, url: "https://evil.example/in" })).isError).toBe(false);
      await vi.waitFor(() => expect(mails.map(({ to, subject }) => [to, subject])).toEqual([told, told]));
      for (const { text } of mails) expect(text).not.toMatch(/https?:|example/);
    } finally {
      Object.assign(env, before);
    }
    await drop(ann, app.id);
  });

  it("lets a suspended app be read, exported and emptied, but not changed", async () => {
    const app = await newApp(ann, "Stopped");
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(app.id).run();
    expect((await api(ann, "GET", "")).body.apps).toMatchObject([{ id: app.id, status: "suspended" }]);
    for (const [method, path, body] of [["PATCH", "", { name: "x" }], ["POST", "/boards", { boards: BOARDS }], ["POST", "/keys", { name: "n", prefix: "sr_sk_AAAAAA", hash: "b".repeat(64) }], ["POST", "/keys/rotate", { name: "server", prefix: app.prefix, new_prefix: "sr_sk_BBBBBB", hash: "b".repeat(64), overlap: true }]] as const) {
      expect((await api(ann, method, `/${app.id}${path}`, body)).body.error, path).toBe("suspended");
    }
    for (const path of ["", "/boards/best/top", "/boards/best/buckets", "/events", "/export"]) expect((await api(ann, "GET", `/${app.id}${path}`)).status, path).toBe(200);
    expect((await api(ann, "POST", `/${app.id}/players/find`, { player: "player-one" })).status).toBe(200);
    expect((await api(ann, "POST", `/${app.id}/players/remove-entry`, { player: "player-one", board: "best", period: null })).body).toEqual({ removed: 1 });
    expect((await api(ann, "POST", `/${app.id}/players/delete`, { player: "player-two" })).body).toEqual({ deleted: true });
    expect((await api(ann, "POST", `/${app.id}/keys/revoke`, { name: "server", prefix: app.prefix })).body).toEqual({ revoked: true });
    await drop(ann, app.id);
  });

  it("takes nothing away while a backup is loaded, also in an app that was suspended before", async () => {
    const app = await newApp(ann, "Loading");
    const calls: [string, object][] = [
      ["players/copy", { player: "player-one" }],
      ["players/remove-entry", { player: "player-one", board: "best", period: null }],
      ["players/remove-made", { from: "2026-01-01T00:00:00Z", to: "2026-01-02T00:00:00Z", check: false }],
      ["players/saves/delete", { player: "player-one", slot: "main" }],
      ["saves/delete", {}],
      ["feedback/delete", { all: true }],
    ];
    const said = async () => Object.fromEntries(await Promise.all(calls.map(async ([path, body]) => [path, (await api(ann, "POST", `/${app.id}/${path}`, body)).body.error])));
    const closed = Object.fromEntries(calls.map(([path]) => [path, "closed_for_now"]));
    const becomes = (status: string) => env.DB.prepare("UPDATE app SET status = ? WHERE id = ?").bind(status, app.id).run();
    await becomes("restoring");
    expect(await said()).toEqual(closed);
    await becomes("suspended");
    expect(Object.values(await said())).not.toContain("closed_for_now");
    await runInDurableObject(object(app.id), async (instance) => {
      await instance.wipe();
      restorePart(instance.store, ['{"hold":true}'], Date.now());
    });
    expect(await said()).toEqual(closed);
    // A deletion goes on: its line in D1 outlives the load.
    expect((await api(ann, "POST", `/${app.id}/players/delete`, { player: "player-one" })).status).toBe(200);
    await drop(ann, app.id);
  });

  it("deletes an app with everything in it, and frees its name", async () => {
    const app = await newApp(ann, "Short life");
    await api(ann, "POST", `/${app.id}/players/delete`, { player: "player-two" });
    await runDurableObjectAlarm(object(app.id)); // Copies the usage to D1.
    const left = () => Promise.all([count("app WHERE id = ?", app.id), count("api_key WHERE app = ?", app.id), count("usage_day WHERE app = ?", app.id), count("deleted_player WHERE app = ?", app.id)]);
    expect(await left()).toEqual([1, 1, 1, 1]);
    for (const bad of [{ name: "short life" }, { name: "" }]) expect((await api(ann, "DELETE", `/${app.id}`, bad)).body.error).toBe("confirm_mismatch");
    expect((await api(ann, "DELETE", `/${app.id}`, {})).body.error).toBe("bad_request");
    expect((await api(ann, "DELETE", `/${app.id}`, { name: "Short life" })).body).toEqual({ deleted: true });

    expect(await left()).toEqual([0, 0, 0, 0]);
    expect((await v1(app.key, "GET", "/boards")).status).toBe(401);
    expect((await api(ann, "GET", `/${app.id}`)).status).toBe(404);
    expect(await count("trail WHERE app = ? AND what = 'app.delete'", app.id)).toBe(1);
    await runInDurableObject(object(app.id), async (instance, state) => {
      expect(await state.storage.getAlarm()).toBe(null);
      expect(state.storage.sql.exec("SELECT name FROM sqlite_master WHERE name NOT LIKE '\\_cf\\_%' ESCAPE '\\'").toArray()).toEqual([]); // Cloudflare drops an object only when it is empty.
      await expect(instance.tellAll()).resolves.toBe(undefined); // A deletion that is tried again has nothing left to tell.
    });
    expect(await runDurableObjectAlarm(object(app.id))).toBe(false);
    const again = (await make(ann, "Short life")).body.id;
    expect(again).not.toBe(app.id);
    await drop(ann, again);
  });

  it("gives an owner 5 new apps a day, so that a new one is no way around the budget", async () => {
    await env.DB.prepare("DELETE FROM verification WHERE identifier LIKE 'apps:%'").run();
    for (let i = 0; i < 5; i++) await drop(ann, (await make(ann, "Again")).body.id);
    expect((await make(ann, "Again")).body.error).toBe("too_many_apps");
    expect((await api(ann, "GET", "")).body.apps).toEqual([]);
  });

  it("says when the last event came, also after the log forgot it, and how full the day is by rows", async () => {
    const app = await newApp(ann, "Quiet");
    const old = new Date(Date.now() - 8 * 86_400_000).toISOString().slice(0, 10);
    await runInDurableObject(object(app.id), ({ store }) => {
      store.all("DELETE FROM event_log");
      store.all("UPDATE usage_day SET day = ?, players = 1", old);
      store.all("INSERT INTO usage_day (day, events, rows_written) VALUES (?, 10, 45000)", today());
    });
    await limitRows(app.id, 100_000); // Of which 90,000 may go.
    expect((await api(ann, "GET", `/${app.id}`)).body).toMatchObject({ last_event_at: `${old}T00:00:00.000Z`, today: { events: 10, used: 50 } });
    await drop(ann, app.id);
  });

  it("finishes a deletion that stopped half way with the daily job, also twice", async () => {
    const app = await newApp(ann, "Half");
    // Somebody's app already has the id of this one as its name. That must not stop the deletion.
    const twin = (await make(ann, app.id)).body.id;
    vi.spyOn(AppObject.prototype, "wipe").mockRejectedValueOnce(new Error("The object did not answer"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await api(ann, "DELETE", `/${app.id}`, { name: "Half" })).status).toBe(500);
    // Gone for everybody at once, and the name is free.
    expect((await api(ann, "GET", "")).body.apps).toMatchObject([{ id: twin }]);
    expect((await v1(app.key, "GET", "/boards")).status).toBe(401);
    expect(await count("app WHERE id = ? AND status = 'deleting'", app.id)).toBe(1);
    for (let i = 0; i < 2; i++) expect(await runJob(env, "finish_deletions", Date.now())).toBe(true);
    expect(await count("app WHERE id = ?", app.id)).toBe(0);
    await drop(ann, twin);
  });

  it("deletes an app again when an older D1 brings it back", async () => {
    const app = await newApp(ann, "Back");
    const row = (await env.DB.prepare("SELECT * FROM app WHERE id = ?").bind(app.id).first())!;
    await drop(ann, app.id);
    await env.DB.prepare(`INSERT INTO app (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => "?")})`).bind(...Object.values(row)).run();
    expect(await runJob(env, "finish_deletions", Date.now())).toBe(true);
    expect(await count("app WHERE id = ?", app.id)).toBe(0);
    // The note that made it possible holds the id only, and goes after 60 days.
    expect(await (await env.BACKUPS.get(`deleted/app/${app.id}`))!.text()).toBe("");
    await runJob(env, "finish_deletions", Date.now() + 61 * 86_400_000);
    expect(await env.BACKUPS.head(`deleted/app/${app.id}`)).toBe(null);
  });

  it("takes no late event into an app that was deleted", async () => {
    const app = await newApp(ann, "Late");
    await runInDurableObject(object(app.id), async (instance, state) => {
      await instance.wipe(true);
      await expect(instance.look("late-player", { hat: "red" }, Date.now(), room(1000))).rejects.toThrow("deleted");
      await expect(instance.wipe()).rejects.toThrow("deleted"); // A restore that was already running.
      expect(state.storage.sql.exec("SELECT name FROM sqlite_master WHERE name = 'player'").toArray()).toEqual([]);
    });
    // The deletion that began goes on, also when it empties the same object again.
    await env.DB.prepare("UPDATE app SET status = 'deleting' WHERE id = ?").bind(app.id).run();
    expect(await runJob(env, "finish_deletions", Date.now())).toBe(true);
    expect(await count("app WHERE id = ?", app.id)).toBe(0);
  });

  it("does not let a running alarm come back after a wipe", async () => {
    const app = await newApp(ann, "Alarm");
    await runInDurableObject(object(app.id), async (instance, state) => {
      expect(await state.storage.getAlarm()).not.toBe(null);
      const running = instance.alarm(); // It waits for D1 while the wipe runs.
      await instance.wipe();
      await running;
      expect(await state.storage.getAlarm()).toBe(null);
      expect(instance.player("player-one")).toBe(null);
      expect(instance.status(room(100))).toEqual({ boards: [], today: { events: 0, used: 0, players: 0, refused: {}, last_line: -1 }, last: null, ended_tests: [], ahead: 0 });
    });
    await drop(ann, app.id);
  });
});

describe("boards, players, events and keys", () => {
  let app: Awaited<ReturnType<typeof newApp>>;
  beforeAll(async () => {
    app = await newApp(ann, "Game");
  });

  it("saves boards and says in words what they do", async () => {
    const extra = { key: "week", title: "Week", mode: "best", period: "week" };
    const checked = await api(ann, "POST", `/${app.id}/boards`, { boards: [extra], check: true });
    expect(checked.body).toEqual({ saved: false, boards: [{ key: "week", result: "created", reads: expect.stringContaining("per week") }] });
    expect((await api(ann, "GET", `/${app.id}`)).body.boards.map((board: { key: string }) => board.key)).toEqual(["daily", "best"]);
    const locked = await api(ann, "POST", `/${app.id}/boards`, { boards: [{ ...BOARDS[1], order: "low" }] });
    expect([locked.status, locked.body]).toEqual([409, { error: "board_in_use", message: REASONS.board_in_use, board: "best", fields: ["order"] }]);
    for (const bad of [{}, { boards: [] }, { boards: [{ ...extra, nonsense: true }] }]) expect((await api(ann, "POST", `/${app.id}/boards`, bad)).status).toBe(400);
  });

  it("shows the top, a player's place and the buckets", async () => {
    const top = await api(ann, "GET", `/${app.id}/boards/daily/top?period=${today()}&segment=PT`);
    expect(top.body).toEqual({
      board: "daily",
      shown: { as: "number", decimals: 0, unit: null },
      period: [today()],
      of: 2,
      list: [
        { place: 1, player: "player-one", handle: expect.any(String), label: expect.any(String), score: 7, tiebreak: 0, period: today() },
        { place: 2, player: "player-two", handle: expect.any(String), label: expect.any(String), score: 3, tiebreak: 0, period: today() },
      ],
      next: null,
    });
    const found = await api(ann, "POST", `/${app.id}/boards/daily/find`, { player: "player-two", period: today() });
    expect(found.body).toMatchObject({ board: "daily", period: [today()], of: 2, place: 2, better: 0, list: [{ place: 1 }, { place: 2, player: "player-two" }] });
    expect(found.text).not.toMatch(/avatar|"look"|"show"/);
    // list_from: a score of 3 is not on the board.
    expect((await api(ann, "POST", `/${app.id}/boards/best/find`, { player: "player-two" })).body).toMatchObject({ of: 1, place: null, better: null });
    expect((await api(ann, "GET", `/${app.id}/boards/best/buckets`)).body).toEqual({ board: "best", description: null, icon: "https://scoreroost.test/icons/ranking.svg", banner: null, shown: { as: "number", decimals: 0, unit: null }, period: [""], buckets: [{ score: 7, count: 1 }, { score: 3, count: 1 }] });

    expect((await api(ann, "GET", `/${app.id}/boards/nope/top`)).body.error).toBe("unknown_board");
    expect((await api(ann, "POST", `/${app.id}/boards/nope/find`, { player: "p" })).status).toBe(404);
    expect((await api(ann, "GET", `/${app.id}/boards/daily/buckets`)).body.error).toBe("no_buckets");
    for (const query of ["?from=1", "?limit=5", "?period=yesterday"]) expect((await api(ann, "GET", `/${app.id}/boards/daily/top${query}`)).status, query).toBe(400);
    for (const bad of [{}, { player: "a@b.test" }, { player: "p", limit: 1 }]) expect((await api(ann, "POST", `/${app.id}/boards/daily/find`, bad)).status).toBe(400);
    // A refused value never comes back.
    for (const player of ["a@b.test", "Ann a@b.test", "192.168.0.1#1234"]) {
      const said = await api(ann, "POST", `/${app.id}/players/find`, { player });
      expect([said.status, said.text.includes(player)], player).toEqual([400, false]);
    }
  });

  it("finds a player with the place of each entry, and gives a copy without the id in the file name", async () => {
    const { body: info } = await api(ann, "POST", `/${app.id}/players/find`, { player: "player-two" });
    expect(info).toEqual({
      player: "player-two",
      handle: expect.any(String),
      label: expect.any(String),
      first_event_at: expect.any(String),
      last_day: today(),
      entries: expect.arrayContaining([
        { board: "daily", title: "Daily", period: today(), segment: "PT", score: 3, tiebreak: 0, place: 2, of: 2, occurred_at: expect.any(String) },
        { board: "best", title: "Best", period: null, segment: null, score: 3, tiebreak: 0, place: null, of: 1, occurred_at: expect.any(String) },
      ]),
    });
    expect(info.entries).toHaveLength(2);
    const copy = await api(ann, "POST", `/${app.id}/players/copy`, { player: "player-two" });
    expect(copy.headers.get("Content-Disposition")).toBe('attachment; filename="player-copy.json"');
    expect(copy.headers.get("Cache-Control")).toBe("no-store");
    expect(copy.body).toMatchObject({ player: "player-two", look: { avatar: 1 }, entries: [{}, {}], events: [{}] });
    for (const path of ["/players/find", "/players/copy"]) expect((await api(ann, "POST", `/${app.id}${path}`, { player: "nobody" })).status).toBe(404);
  });

  it("lists events, removes one entry and deletes a player", async () => {
    const { events } = (await api(ann, "GET", `/${app.id}/events`)).body;
    expect(events[0]).toMatchObject({ player: "player-two", handle: expect.any(String), refused: null, scores: [{ board: "daily", result: "counted" }, { board: "best", result: "counted" }] });
    const remove = { player: "player-one", board: "daily", period: today() };
    expect((await api(ann, "POST", `/${app.id}/players/remove-entry`, remove)).body).toEqual({ removed: 1 });
    expect((await api(ann, "POST", `/${app.id}/players/remove-entry`, remove)).body).toEqual({ removed: 0 });
    expect((await api(ann, "POST", `/${app.id}/players/delete`, { player: "player-one" })).body).toEqual({ deleted: true });
    expect((await api(ann, "POST", `/${app.id}/players/find`, { player: "player-one" })).body.error).toBe("no_player");
    // The second list, for after a restore.
    expect(await count("deleted_player WHERE app = ?", app.id)).toBe(1);
  });

  it("pages through a long board", async () => {
    const batch = (from: number, length: number) => ({ board: "best", entries: Array.from({ length }, (_, i) => ({ player: `many-${from + i}`, occurred_at: now(), score: 10 + from + i })) });
    for (const body of [batch(0, 100), batch(100, 5)]) expect((await v1(app.key, "POST", "/import", body)).status).toBe(200);
    const first = (await api(ann, "GET", `/${app.id}/boards/best/top`)).body;
    expect([first.of, first.list.length, first.next]).toEqual([105, 100, expect.any(String)]);
    const second = (await api(ann, "GET", `/${app.id}/boards/best/top?from=${first.next}`)).body;
    expect([second.list.length, second.list[0].place, second.next]).toEqual([5, 101, null]);
  });

  it("exports the whole app, one JSON line for each part", async () => {
    const lines = (await api(ann, "GET", `/${app.id}/export`)).text.split("\n").filter(Boolean);
    for (const line of lines) JSON.parse(line);
    // The last of the players from the long board is in it too.
    for (const player of ["player-two", "many-0", "many-104"]) expect(lines.join("\n")).toContain(`"${player}"`);
  });

  it("saves one board as a file for a spreadsheet, with a line in the trail", async () => {
    const other = await newApp(ann, "Sheet");
    const post = (id: string, body: object) => v1(other.key, "POST", "/events", { player: id, occurred_at: now(), ...body }, { "Idempotency-Key": id });
    await post("-cheat", { segment: "BR", scores: [{ board: "daily", score: -4 }, { board: "best", score: 50 }] });
    await api(ann, "POST", `/${other.id}/players/hidden`, { player: "-cheat", from: "everyone" });
    await api(ann, "POST", `/${other.id}/players/hidden`, { player: "player-two", from: "public" });
    const res = await api(ann, "GET", `/${other.id}/boards/daily/csv`);
    const time = expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    expect(res.text.trimEnd().split("\n").map((line) => line.split(","))).toEqual([
      ["period", "place", "player", "score", "tiebreak", "segment", "time", "hidden"],
      [today(), "1", "player-one", "7", "0", "PT", time, ""],
      [today(), "2", "player-two", "3", "0", "PT", time, "public"],
      [today(), "", "'-cheat", "-4", "0", "BR", time, "everyone"],
    ]);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toBe(`attachment; filename="daily-${today()}.csv"`);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect((await api(ann, "GET", `/${other.id}/boards/daily/csv?segment=BR&period=${today()}`)).text.trimEnd().split("\n")).toHaveLength(2);
    expect(await count("trail WHERE app = ? AND what = 'board.file daily'", other.id)).toBe(2);
    expect((await api(ann, "GET", `/${other.id}/boards/nope/csv`)).body.error).toBe("unknown_board");
    expect((await api(ann, "GET", `/${other.id}/boards/daily/csv?other=1`)).body.error).toBe("bad_request");
    expect(await count("trail WHERE app = ? AND what LIKE 'board.file%'", other.id)).toBe(2);
    await drop(ann, other.id);
  });

  it("saves the last events and the actions of each day as files, and only the first is in the trail", async () => {
    const other = await newApp(ann, "Files", false);
    const post = (key: string, body: object) => v1(other.key, "POST", "/events", { player: "-p1", occurred_at: "2026-01-01T00:00:00Z", ...body }, { "Idempotency-Key": key });
    const at = now();
    // One result that counts, one on a closed board and an action, all in one event.
    expect((await api(ann, "POST", `/${other.id}/boards`, { boards: [{ key: "shut", title: "Shut", mode: "best", archived: true }] })).body.saved).toBe(true);
    expect((await post("k1", { occurred_at: at, segment: "PT", look: { avatar: 1 }, scores: [{ board: "best", score: -4 }, { board: "shut", score: 9 }], actions: [{ name: "puzzle", amount: 3 }] })).status).toBe(200);
    expect((await post("k2", { actions: [{ name: "puzzle" }] })).status).toBe(422);
    const res = await api(ann, "GET", `/${other.id}/events/csv`);
    const time = expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    expect(res.text.trimEnd().split("\n").map((line) => line.split(","))).toEqual([
      ["event", "received_at", "occurred_at", "key", "player", "kind", "name", "period", "result", "reason", "score", "tiebreak", "amount", "segment"],
      ["1", time, "", "", "", "event", "", "", "refused", "too_old", "", "", "", ""],
      ["0", time, new Date(at).toISOString(), "k1", "'-p1", "board", "best", "", "counted", "", "-4", "", "", "PT"],
      ["0", time, new Date(at).toISOString(), "k1", "'-p1", "board", "shut", "", "refused", "archived", "9", "", "", "PT"],
      ["0", time, new Date(at).toISOString(), "k1", "'-p1", "action", "puzzle", "", "", "", "", "", "3", "PT"],
    ]);
    expect(["Content-Type", "Content-Disposition", "Cache-Control"].map((name) => res.headers.get(name))).toEqual(["text/csv; charset=utf-8", `attachment; filename="events-last-7-days-${today()}.csv"`, "no-store"]);
    expect((await api(ann, "GET", `/${other.id}/events/csv?days=1`)).body.error).toBe("bad_request");
    expect(await count("trail WHERE app = ? AND what = 'event.file'", other.id)).toBe(1);

    const days = await api(ann, "GET", `/${other.id}/stats/csv?days=760`);
    expect(days.text).toBe(`day,action,times,amount\n${today()},puzzle,1,3\n`);
    expect(["Content-Type", "Content-Disposition", "Cache-Control"].map((name) => days.headers.get(name))).toEqual(["text/csv; charset=utf-8", `attachment; filename="actions-760-days-${today()}.csv"`, "no-store"]);
    for (const bad of ["days=761", "days=0", "days=x", "other=1"]) expect((await api(ann, "GET", `/${other.id}/stats/csv?${bad}`)).body.error, bad).toBe("bad_request");
    // Each number of today has its lines beside it.
    const played = `/${other.id}/players?played=today`;
    expect((await api(ann, "GET", `/${other.id}/events`)).body).toMatchObject({ events: [{ id: 1, refused: "too_old" }, { id: 0, player: "-p1" }], today: { day: today(), players: 1, events: { n: 2, listed: 2, why: [] }, refused: [{ reason: "archived", n: 1, listed: 1 }, { reason: "too_old", n: 1, listed: 1 }] } });
    expect((await api(ann, "GET", `/${other.id}`)).body.today).toMatchObject({ events: 2, players: 1, last_line: 1 });
    expect((await api(ann, "GET", played)).body).toMatchObject({ day: { day: today(), players: 1 }, players: [{ player: "-p1" }], next: null });
    expect((await api(ann, "GET", `/${other.id}/players?played=yesterday`)).body.error).toBe("bad_request");
    // A deleted player is in no line. What was refused, and that something came, stays.
    await api(ann, "POST", `/${other.id}/players/delete`, { player: "-p1" });
    const left = (await api(ann, "GET", `/${other.id}/events/csv`)).text;
    expect(left).not.toMatch(/-p1|puzzle/);
    expect(left.trimEnd().split("\n").slice(1).map((line) => line.split(",").slice(5, 10).join())).toEqual(["call,delete,,,", "event,,,refused,too_old", "deleted,,,,", "board,shut,,refused,archived"]);
    expect((await api(ann, "GET", played)).body).toMatchObject({ day: { players: 1 }, players: [], next: null });
    await drop(ann, other.id);
  });

  it("opens and sets a total for an owner or an admin only, and a member may close it", async () => {
    const other = await newApp(ann, "Totals", false);
    const at = `/${other.id}/setup`;
    const pot = (more: object = {}) => ({ counters: [{ key: "pot", title: "Pot", for: "everyone", ...more }] });
    const { workspace } = (await api(ann, "GET", `/${other.id}`)).body;
    await env.DB.prepare("INSERT INTO member SELECT ?, id, 'member', ? FROM user WHERE email = ? ON CONFLICT DO UPDATE SET role = excluded.role").bind(workspace.id, Date.now(), bob.email).run();
    const lineOf = async () => (await api(ann, "GET", at)).body.counters[0];

    expect((await api(bob, "POST", at, pot())).body.counters).toMatchObject([{ result: "created" }]);
    for (const check of [true, false]) expect((await api(bob, "POST", at, { ...pot({ public: true }), check })).body.error).toBe("not_allowed");
    expect((await api(ann, "POST", at, pot({ public: true }))).body.counters).toMatchObject([{ result: "changed", reads: expect.stringContaining("It's public") }]);
    // What is stored may go back, also without the mark, and then nothing changes.
    for (const same of [pot({ public: true }), pot()]) expect((await api(bob, "POST", at, same)).body.counters).toMatchObject([{ result: "same" }]);
    // One that is off and marked opens again when it is turned on.
    expect((await api(bob, "POST", at, pot({ off: true }))).body.saved).toBe(true);
    for (const on of [pot(), pot({ public: true })]) expect((await api(bob, "POST", at, on)).body.error).toBe("not_allowed");
    expect((await api(ann, "POST", at, pot())).body.saved).toBe(true);

    expect((await api(ann, "POST", `/${other.id}/counters`, { counter: "pot", set: 7 })).body).toEqual({ counter: "pot", value: 7 });
    expect(await lineOf()).toMatchObject({ public: true, value: 7 });
    expect((await api(bob, "POST", `/${other.id}/counters`, { counter: "pot", set: 9 })).body.error).toBe("not_allowed");
    expect((await api(ann, "POST", `/${other.id}/counters`, { counter: "nope", set: 9 })).body.error).toBe("unknown_counter");
    expect(await count("trail WHERE app = ? AND what LIKE 'counter.set%'", other.id)).toBe(1);
    expect(await count("trail WHERE app = ? AND what = 'counter.set pot'", other.id)).toBe(1);

    expect((await api(bob, "POST", at, pot({ public: false }))).body.saved).toBe(true);
    expect(await lineOf()).toMatchObject({ public: false, value: 7 });
    await env.DB.prepare("DELETE FROM member WHERE workspace = ? AND user = (SELECT id FROM user WHERE email = ?)").bind(workspace.id, bob.email).run();
    await drop(ann, other.id);
  });

  it("takes a key only as name, prefix and hash, and never a whole one", async () => {
    const whole = newKey();
    for (const body of [{ name: whole.key, prefix: whole.prefix, hash: whole.hash }, { name: "n", prefix: whole.key, hash: whole.hash }, { name: "n", prefix: whole.prefix, hash: whole.hash, key: whole.key }]) {
      const res = await api(ann, "POST", `/${app.id}/keys`, body);
      expect(res.body).toEqual({ error: "whole_key", message: REASONS.whole_key });
    }
    expect((await api(ann, "POST", `/${app.id}/keys/revoke`, { name: whole.key, prefix: whole.prefix })).body.error).toBe("whole_key");
    expect((await api(ann, "POST", `/${app.id}/keys`, { name: "n", prefix: "sr_sk_AAAAAAA", hash: whole.hash })).body.error).toBe("bad_request");

    const key = newKey();
    const add = { name: "browser", prefix: key.prefix, hash: key.hash };
    expect((await api(ann, "POST", `/${app.id}/keys`, add)).body).toEqual({ name: "browser", prefix: key.prefix, kind: "full" });
    expect((await v1(key.key, "GET", "/boards")).status).toBe(200);
    expect((await api(ann, "POST", `/${app.id}/keys/revoke`, { name: "browser", prefix: key.prefix })).body).toEqual({ revoked: true });
    expect((await api(ann, "POST", `/${app.id}/keys/revoke`, { name: "browser", prefix: key.prefix })).status).toBe(404);
    expect((await api(ann, "POST", `/${app.id}/keys`, add)).body.error).toBe("used_before");
    expect((await v1(key.key, "GET", "/boards")).status).toBe(401);
    const { keys } = (await api(ann, "GET", `/${app.id}`)).body;
    expect(keys.map((line: { name: string; revoked: number | null }) => [line.name, line.revoked !== null])).toEqual([["server", false], ["browser", true]]);

    const [old, next] = [newKey(), newKey()];
    await api(ann, "POST", `/${app.id}/keys`, { name: "turned", prefix: old.prefix, hash: old.hash });
    const rotate = { name: "turned", prefix: old.prefix, new_prefix: next.prefix, hash: next.hash, overlap: false };
    expect((await api(ann, "POST", `/${app.id}/keys/rotate`, { ...rotate, new_prefix: next.key })).body.error).toBe("whole_key");
    expect((await api(ann, "POST", `/${app.id}/keys/rotate`, { ...rotate, overlap: undefined })).body.error).toBe("bad_request");
    expect((await api(ann, "POST", `/${app.id}/keys/rotate`, rotate)).body).toEqual({ name: "turned", prefix: next.prefix, old_stops: null });
    expect([(await v1(old.key, "GET", "/boards")).status, (await v1(next.key, "GET", "/boards")).status]).toEqual([401, 200]);
    expect(await api(ann, "POST", `/${app.id}/keys/rotate`, { ...rotate, new_prefix: "sr_sk_CCCCCC", hash: "d".repeat(64) })).toMatchObject({ status: 404, body: { error: "no_key" } });
  });

  it("makes a public key, changes its websites, shows it again and stops it", async () => {
    const at = `/${app.id}/public-keys`;
    for (const bad of [{ name: "n" }, { name: "n", origins: ["https://game.example/path"] }, { name: "n", origins: ["http://game.example"] }, { name: "n", origins: ["https://*.game.example"] }, { name: "n", origins: [], key: "x" }]) expect((await api(ann, "POST", at, bad)).body.error, JSON.stringify(bad)).toBe("bad_request");
    const made = (await api(ann, "POST", at, { name: "website", origins: ["https://game.example"] })).body;
    expect(made).toEqual({ key: expect.stringMatching(/^sr_pk_/), name: "website", origins: ["https://game.example"], created: expect.any(Number), revoked: null });
    const changed = { ...made, origins: ["https://game.example", "http://localhost:5173"] };
    expect((await api(ann, "PATCH", at, { key: made.key, origins: changed.origins })).body).toEqual(changed);
    expect((await api(ann, "GET", at)).body).toEqual({ keys: [changed] });
    expect((await worker(`${SITE}/v1/public/${made.key}/boards/best/top`)).status).toBe(404); // The board is not public.
    expect((await api(ann, "POST", `${at}/revoke`, { key: made.key })).body).toEqual({ revoked: true });
    for (const [method, path] of [["POST", `${at}/revoke`], ["PATCH", at]] as const) expect(await api(ann, method, path, { key: made.key })).toMatchObject({ status: 404, body: { error: "no_public_key" } });
    forgetKeys();
    expect((await worker(`${SITE}/v1/public/${made.key}/boards/best/top`)).status).toBe(401);
    expect((await api(ann, "GET", at)).body.keys).toEqual([{ ...changed, revoked: expect.any(Number) }]);
  });

  it("streams the export piece by piece", async () => {
    const pieces: Record<string, { lines: string[]; next: string | null }> = { start: { lines: ['{"a":1}'], next: "1" }, "1": { lines: [], next: "2" }, "2": { lines: ['{"b":2}', '{"c":3}'], next: null } };
    const asked = vi.spyOn(AppObject.prototype, "exportPart").mockImplementation(async (from) => pieces[from ?? "start"]!);
    const res = await api(ann, "GET", `/${app.id}/export`);
    expect(res.text).toBe('{"a":1}\n{"b":2}\n{"c":3}\n');
    expect(asked.mock.calls).toEqual([[null, false, undefined], ["1", false, undefined], ["2", false, undefined]]); // With the names.
    expect(res.headers.get("Content-Type")).toBe("application/x-ndjson");
    expect(res.headers.get("Content-Disposition")).toBe(`attachment; filename="scoreroost-export-${today()}.ndjson"`);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});

/** What milestone 4 added: rewards, a player's progress, webhooks and the test app. */
describe("rewards, players, webhooks and a test app", () => {
  let app: Awaited<ReturnType<typeof newApp>>;
  const SETUP = {
    streaks: [{ key: "days", title: "Days", on: "puzzle" }],
    currencies: [{ key: "coins", title: "Coins", earn: [{ on: "puzzle", each: 5 }] }],
    goals: [{ key: "first-puzzle", title: "First puzzle", steps: [{ on: "puzzle", count: 1 }], gives: [{ currency: "coins", amount: 10 }] }],
  };
  const info = async (id: string) => (await api(ann, "GET", `/${id}`)).body;

  beforeAll(async () => {
    app = await newApp(ann, "Rewards");
  });

  it("checks rewards without saving, saves them, and says what players have", async () => {
    const at = `/${app.id}/setup`;
    const checked = await api(ann, "POST", at, { ...SETUP, check: true });
    expect(checked.body).toMatchObject({ saved: false, streaks: [{ key: "days", reads: expect.stringContaining("`puzzle`") }], goals: [{ key: "first-puzzle" }] });
    expect((await api(ann, "GET", at)).body).toMatchObject({ streaks: [], currencies: [], goals: [] });
    expect((await api(ann, "POST", at, SETUP)).body.saved).toBe(true);
    // `complete` stays with the API, a replay only checks, and a name that is not ours is refused.
    for (const bad of [{ complete: true }, { replay: true }, { replay: true, check: false }, { streaks: [{ key: "x", title: "x", on: "not an action" }] }]) expect((await api(ann, "POST", at, bad)).status, JSON.stringify(bad)).toBe(400);
    expect((await api(ann, "GET", at)).body).toMatchObject({
      streaks: [{ key: "days", held: false, off: false, reads: expect.stringContaining("A day counts") }],
      currencies: [{ key: "coins", held: false }],
      goals: [{ key: "first-puzzle", held: false, players: [], starts: null }],
    });

    expect((await v1(app.key, "POST", "/events", { player: "player-one", occurred_at: now(), actions: [{ name: "puzzle" }] }, { "Idempotency-Key": "act" })).status).toBe(200);
    const { streaks, goals } = (await api(ann, "GET", at)).body;
    expect([streaks[0].held, goals[0].held, goals[0].players]).toEqual([true, true, [{ level: 1, count: 1 }]]);
    const locked = await api(ann, "POST", at, { streaks: [{ key: "days", title: "Days", on: "other" }] });
    expect([locked.status, locked.body]).toMatchObject([409, { error: "setup_in_use", fields: ["on"] }]);
    // Turned off, it stays in the list.
    const { reads: _, held: __, ...rule } = streaks[0];
    expect((await api(ann, "POST", at, { streaks: [{ ...rule, off: true }] })).body.saved).toBe(true);
    expect((await api(ann, "GET", at)).body.streaks).toMatchObject([{ key: "days", off: true }]);
    expect((await api(ann, "POST", at, { streaks: [rule] })).body.saved).toBe(true);
  });

  it("shows a player's progress with the lines of a balance, hides them and makes a move code", async () => {
    const at = `/${app.id}/players`;
    const { body: progress } = await api(ann, "POST", `${at}/progress`, { player: "player-one" });
    expect(progress).toMatchObject({
      streaks: [{ streak: "days", run: 1, state: "done_today" }],
      currencies: [{ currency: "coins", balance: 15, lines: [{ amount: 10, why: "goal:first-puzzle" }, { amount: 5, why: "on:puzzle" }] }],
      goals: [{ goal: "first-puzzle", done: true }],
    });
    expect((await api(ann, "POST", `${at}/progress`, { player: "nobody" })).body.error).toBe("no_player");

    expect((await api(ann, "POST", `${at}/hidden`, { player: "player-one", from: "public" })).body).toEqual({ hidden: "public" });
    expect((await api(ann, "POST", `${at}/find`, { player: "player-one" })).body.hidden).toBe("public");
    expect((await api(ann, "GET", `/${app.id}/boards/best/top`)).body.list).toMatchObject([{ player: "player-one", hidden: "public" }]);
    expect((await api(ann, "POST", `${at}/hidden`, { player: "player-one", from: "nobody" })).status).toBe(200);
    expect((await api(ann, "POST", `${at}/hidden`, { player: "player-one", from: "me" })).status).toBe(400);

    const made = await api(ann, "POST", `${at}/move-code`, { player: "player-one", kind: "move" });
    expect(made.body).toEqual({ code: expect.stringMatching(/^[A-HJ-NP-Z2-9]{8}$/), expires_at: expect.any(String) });
    expect(made.headers.get("Cache-Control")).toBe("no-store");
    await runInDurableObject(object(app.id), async (instance) => expect(await instance.useMoveCode(made.body.code, room(1e9))).toEqual({ player: "player-one" }));
    expect((await api(ann, "POST", `${at}/move-code`, { player: "nobody", kind: "recovery" })).body.error).toBe("no_player");
  });

  it("keeps a webhook's secret in an answer of its own, and hides the address from who cannot manage", async () => {
    const at = `/${app.id}/webhooks`;
    expect((await api(ann, "POST", at, { url: "https://10.0.0.1/in", events: ["level.up"] })).body.error).toBe("bad_webhook_url");
    const made = (await api(ann, "POST", at, { url: "https://hooks.game.example/in/s3cret", events: ["goal.done", "level.up"] })).body;
    expect(made).toEqual({ id: expect.any(String), url: "https://hooks.game.example/in/s3cret", events: ["goal.done", "level.up"], off: false, failing_since: null });
    const listed = await api(ann, "GET", at);
    expect(listed.body).toEqual({ webhooks: [made], messages: [] });
    expect(listed.text).not.toContain("sr_wh_");
    const { secret } = (await api(ann, "POST", `${at}/secret`, { id: made.id })).body;
    expect(secret).toMatch(/^sr_wh_/);
    expect((await api(ann, "POST", `${at}/new-secret`, { id: made.id })).body).toEqual({ id: made.id, secret: expect.not.stringContaining(secret), old_secret_until: expect.any(String) });
    expect((await api(ann, "POST", `${at}/send-again`, { number: 1 })).body.error).toBe("no_webhook");

    // What a message says is read one at a time, only by who may manage, and only in its own app.
    // Two lines by hand, so that nothing is sent from here: a message, and an action for another app of the studio, which stands in the same table.
    const line = (number: number, endpoint: string, kind: string) =>
      runInDurableObject(object(app.id), ({ store }) => store.all("INSERT INTO outbox (number, endpoint, kind, body, state, ends) VALUES (?, ?, ?, ?, 'sent', ?)", number, endpoint, kind, JSON.stringify({ type: kind, data: {} }), Date.now() + 60_000));
    await line(7, made.id, "test");
    await line(8, "other", "studio");
    const said = await api(ann, "POST", `${at}/message`, { number: 7 });
    expect(said.body).toEqual({ sent: JSON.stringify({ id: 7, type: "test", data: {} }) });
    for (const number of [8, 9]) expect((await api(ann, "POST", `${at}/message`, { number })).body.error, String(number)).toBe("no_webhook");
    await runInDurableObject(object(app.id), ({ store }) => store.all("DELETE FROM outbox"));

    // Turned off by the developer, it has no failure of ours to show.
    await runInDurableObject(object(app.id), ({ store }) => store.all("UPDATE endpoint SET failing = ?", Date.now()));
    expect((await api(ann, "POST", at, { id: made.id, url: made.url, events: made.events, off: true })).body).toMatchObject({ off: true, failing_since: null });

    // Another app of the same person does not reach it by its id.
    const other = (await make(ann, "Other rewards")).body.id;
    for (const path of ["secret", "new-secret", "remove"]) expect((await api(ann, "POST", `/${other}/webhooks/${path}`, { id: made.id })).status, path).toBe(404);
    await drop(ann, other);

    const bobs = (await api(bob, "GET", "")).body.workspaces[0].id;
    await env.DB.prepare("INSERT INTO member SELECT ?, id, 'viewer', ? FROM user WHERE email = ?").bind((await info(app.id)).workspace.id, Date.now(), bob.email).run();
    expect((await api(bob, "GET", at)).body.webhooks).toMatchObject([{ url: "https://hooks.game.example/…" }]);
    await env.DB.prepare("DELETE FROM member WHERE workspace <> ? AND user = (SELECT id FROM user WHERE email = ?)").bind(bobs, bob.email).run();

    expect((await api(ann, "POST", `${at}/remove`, { id: made.id })).body).toEqual({ removed: true });
    expect((await api(ann, "GET", at)).body.webhooks).toEqual([]);
  });

  it("gives and takes points and changes a counter for a player, once for each key, and notes it without the player", async () => {
    const made = await newApp(ann, "Support");
    const setup = {
      currencies: [{ key: "coins", title: "Coins" }],
      counters: [{ key: "luck", title: "Luck", start: 3, most: 10 }, { key: "pot", title: "Pot", for: "everyone" }],
    };
    expect((await api(ann, "POST", `/${made.id}/setup`, setup)).body.saved).toBe(true);
    const at = `/${made.id}/players`;
    const points = (body: object) => api(ann, "POST", `${at}/points`, { player: "player-one", currency: "coins", reason: "support", ...body });
    const progress = async () => (await api(ann, "POST", `${at}/progress`, { player: "player-one" })).body;

    expect((await points({ key: "give", amount: 40 })).body).toEqual({ duplicate: false, currency: "coins", amount: 40, balance: 40, level: null });
    expect((await points({ key: "give", amount: 40 })).body).toEqual({ duplicate: true });
    const short = await points({ key: "take", amount: -100 });
    expect([short.status, short.body.error]).toEqual([409, "not_enough"]);
    expect((await points({ key: "take", amount: -100, to_zero: true })).body).toMatchObject({ amount: -40, balance: 0 });
    expect((await progress()).currencies).toMatchObject([{ balance: 0, lines: [{ amount: -40, why: "app:support" }, { amount: 40, why: "app:support" }] }]);

    const counter = (body: object) => api(ann, "POST", `${at}/counters`, { player: "player-one", counter: "luck", key: "luck-1", add: 4, ...body });
    expect((await counter({})).body).toEqual({ duplicate: false, counter: "luck", value: 7 });
    expect((await counter({})).body).toEqual({ duplicate: true });
    const { counters } = await progress();
    expect(counters).toMatchObject([{ counter: "luck", value: 7 }, { counter: "pot", shared: true }]);
    expect(counters[0]).not.toHaveProperty("shared");

    for (const bad of [{ reason: "he asked for it" }, { amount: 0 }, { player: undefined }]) expect((await points({ key: "bad", amount: 1, ...bad })).status, JSON.stringify(bad)).toBe(400);
    expect((await counter({ key: "bad", add: 0 })).status).toBe(400);
    expect((await points({ key: "who", amount: 1, player: "nobody" })).body.error).toBe("no_player");

    const noted = await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND what LIKE 'player.%' ORDER BY what").bind(made.id).all<{ what: string }>();
    expect(noted.results.map(({ what }) => what)).toEqual([
      // Each valid call has a line, also the four that changed nothing: a key again, too few coins, and a player that we do not have.
      ...Array(2).fill("player.counter (asked for)"),
      ...Array(5).fill("player.points (asked for)"),
    ]);
    await drop(ann, made.id);
  });

  it("lists past periods, reads the points history, mends a streak and takes a goal back, with no player in the trail", async () => {
    const made = await newApp(ann, "Mend");
    const setup = {
      currencies: [{ key: "coins", title: "Coins" }],
      streaks: [{ key: "days", title: "Days", on: "puzzle", freezes: { start: 0, max: 2 } }],
      goals: [
        { key: "first", title: "First", steps: [{ on: "puzzle", count: 1 }], gives: [{ currency: "coins", amount: 10 }] },
        { key: "all", title: "All", steps: [{ on: "puzzle", count: 9 }], for: "everyone" },
      ],
    };
    expect((await api(ann, "POST", `/${made.id}/setup`, setup)).body.saved).toBe(true);
    expect((await v1(made.key, "POST", "/events", { player: "player-one", occurred_at: now(), actions: [{ name: "puzzle" }] }, { "Idempotency-Key": "mend" })).status).toBe(200);

    expect((await api(ann, "GET", `/${made.id}/boards/daily/periods?limit=1`)).body).toEqual({ board: "daily", periods: [{ period: today(), of: 2 }], next: today() });
    expect((await api(ann, "GET", `/${made.id}/boards/daily/periods?from=${today()}`)).body).toMatchObject({ periods: [], next: null });
    expect((await api(ann, "GET", `/${made.id}/boards/none/periods`)).body.error).toBe("unknown_board");

    const at = `/${made.id}/players`;
    const post = (path: string, body: object) => api(ann, "POST", `${at}/${path}`, { player: "player-one", ...body });
    expect((await post("points", { key: "give", currency: "coins", amount: 5, reason: "support" })).status).toBe(200);
    const page = (await post("history", { currency: "coins", limit: 1 })).body;
    expect(page.lines).toMatchObject([{ currency: "coins", amount: 5, reason: "app:support" }]);
    expect((await post("history", { currency: "coins", limit: 1, from: page.next })).body.lines).toMatchObject([{ amount: 10, reason: "goal:first" }]);

    expect((await post("streaks", { key: "run", streak: "days", run: 9 })).body).toMatchObject({ duplicate: false, streak: "days", run: 10 });
    expect((await post("streaks", { key: "run", streak: "days", run: 9 })).body).toEqual({ duplicate: true });
    expect((await post("streaks", { key: "gift", streak: "days", freezes: 5 })).body).toMatchObject({ freezes: 2 });
    for (const bad of [{ key: "bad", streak: "days" }, { key: "bad", streak: "days", run: 1, freezes: 1 }]) expect((await post("streaks", bad)).status).toBe(400);

    const goals = async () => (await post("progress", {})).body.goals;
    expect(await goals()).toMatchObject([{ goal: "first", done: true }, { goal: "all", shared: true }]);
    expect((await goals())[0]).not.toHaveProperty("shared");
    expect((await post("remove-goal", { goal: "all" })).body.error).toBe("goal_for_everyone");
    expect((await post("remove-goal", { goal: "first" })).body).toEqual({ removed: true });
    expect((await post("remove-goal", { goal: "first" })).body).toEqual({ removed: false });
    expect((await goals())[0]).toMatchObject({ done: false });
    expect((await post("give-goal", { key: "give-goal", goal: "first" })).body).toEqual({ duplicate: false, goal: "first", level: 1, given: true });
    expect((await post("give-goal", { key: "give-goal", goal: "first" })).body).toEqual({ duplicate: true });
    expect((await post("give-goal", { key: "give-again", goal: "first" })).body).toMatchObject({ given: false });
    expect((await goals())[0]).toMatchObject({ done: true });
    expect((await post("remove-goal", { goal: "first" })).body).toEqual({ removed: true });

    const noted = await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND what LIKE 'player.%' ORDER BY what").bind(made.id).all<{ what: string }>();
    expect(noted.results.map(({ what }) => what)).toEqual([
      ...Array(4).fill("player.goal (asked for)"),
      ...Array(3).fill("player.goal_give (asked for)"),
      "player.points (asked for)",
      ...Array(3).fill("player.streak (asked for)"),
    ]);

    // Without a line in the trail there is no change.
    await env.DB.prepare("CREATE TRIGGER no_trail BEFORE INSERT ON trail BEGIN SELECT RAISE(ABORT, 'down'); END").run();
    const before = await post("progress", {});
    for (const [path, body] of [
      ["points", { key: "unseen", currency: "coins", amount: 5, reason: "support" }],
      ["counters", { key: "unseen-2", counter: "luck", add: 1 }],
      ["streaks", { key: "unseen-3", streak: "days", run: 20 }],
      ["give-goal", { key: "unseen-4", goal: "first" }],
      ["remove-goal", { goal: "first" }],
    ] as const) expect((await post(path, body)).status, path).toBe(500);
    await env.DB.prepare("DROP TRIGGER no_trail").run();
    expect((await post("progress", {})).body).toEqual(before.body);
    await drop(ann, made.id);
  });

  it("counts who came back 7 and 30 days later, and says not yet for a week that is too young", async () => {
    const made = await newApp(ann, "Back", false);
    const NOW = Date.parse("2030-06-12T12:00:00Z"); // A Wednesday.
    const weeks = await runInDurableObject(object(made.id), ({ store }) => {
      // The first moment, and the last day with an event. Null is a player who never sent one.
      const players: [string, string | null][] = [
        ["2030-04-21T23:00:00Z", "2030-06-01"], // Before the 8 weeks.
        ["2030-04-22T10:00:00Z", "2030-04-28"], // 6 days.
        ["2030-04-22T10:00:00Z", "2030-04-29"], // 7 days.
        ["2030-04-22T10:00:00Z", "2030-05-22"], // 30 days.
        ["2030-04-28T23:59:00Z", "2030-05-28"], // 30 days, the last of that week.
        ["2030-04-22T10:00:00Z", null],
        ["2030-05-06T00:00:00Z", "2030-05-06"],
        ["2030-05-27T00:00:00Z", "2030-06-05"],
        ["2030-06-03T00:00:00Z", "2030-06-12"],
      ];
      for (const [i, [created, last]] of players.entries()) store.all("INSERT INTO player (external_id, handle, created, last_day) VALUES (?, ?, ?, ?)", `made-up-${i}`, `handle-${i}`, Date.parse(created), last);
      return retention(store, NOW);
    });
    expect(weeks.map(({ week, joined, after_7, after_30 }) => [week, joined, after_7, after_30])).toEqual([
      ["2030-06-10", 0, null, null],
      ["2030-06-03", 1, null, null],
      ["2030-05-27", 1, 1, null],
      ["2030-05-20", 0, 0, null],
      ["2030-05-13", 0, 0, null],
      ["2030-05-06", 1, 0, 0],
      ["2030-04-29", 0, 0, 0],
      ["2030-04-22", 4, 3, 2],
    ]);
    const { body } = await api(ann, "GET", `/${made.id}/stats`);
    expect(body.weeks).toHaveLength(8);
    // The answer stays for an hour, so that a loop does not read every player each time. All weeks together, because a new one can begin in that hour.
    const joined = async () => (await api(ann, "GET", `/${made.id}/stats`)).body.weeks.reduce((all: number, week: { joined: number }) => all + week.joined, 0);
    const first = await joined();
    await runInDurableObject(object(made.id), ({ store }) => store.all("INSERT INTO player (external_id, handle, created, last_day) VALUES ('new', 'handle-new', ?, ?)", store.now(), today()));
    expect(await joined()).toBe(first);
    await runInDurableObject(object(made.id), ({ store }) => void (store.offset += 3_600_000));
    expect(await joined()).toBe(first + 1);
    await drop(ann, made.id);
  });

  it("takes counters, rules and leagues, says what each does, and how often a rule on trial would have run", async () => {
    const at = `/${app.id}/setup`;
    const counters = [{ key: "energy", title: "Energy", most: 5 }];
    const leagues = [{ key: "weekly", title: "Weekly", on: "puzzle", tiers: ["Bronze", "Silver"] }];
    // As the form sends them.
    const rules = [
      {
        key: "bonus",
        title: "Bonus",
        on: "puzzle",
        when: toCondition({ any: true, rows: [{ left: "balance.coins", op: ">", right: "0" }, { any: false, rows: [{ left: "amount", op: ">=", right: "2" }, { left: "streak.days", op: ">", right: "0" }] }] }),
        do: [
          { kind: "add" as const, counter: "energy", by: "amount", action: "", tell: "" },
          { kind: "act" as const, counter: "", by: "1", action: "spin", tell: "" },
          { kind: "tell" as const, counter: "", by: "", action: "", tell: "won" },
        ].map(toEffect),
      },
      { key: "later", title: "Later", on: "puzzle", trial: true, do: [{ set: "energy", to: 1 }] },
    ];
    const checked = await api(ann, "POST", at, { counters, rules, leagues, check: true });
    expect(checked.body).toMatchObject({ saved: false, counters: [{ reads: expect.stringContaining("from 0 to 5") }], rules: [{ reads: expect.stringContaining("`puzzle`") }, { reads: expect.stringContaining("on trial") }], leagues: [{ reads: expect.stringContaining("Bronze") }] });
    expect((await api(ann, "GET", at)).body).toMatchObject({ counters: [], rules: [], leagues: [], guest_days: 90 });
    expect((await api(ann, "POST", at, { counters, rules, leagues })).body.saved).toBe(true);
    // A name that the setup does not have is refused, and the form says the same before.
    expect((await api(ann, "POST", at, { rules: [{ ...rules[0], when: ["counter.gems", "=", 1] }] })).body).toMatchObject({ error: "unknown_name" });
    let setup = (await api(ann, "GET", at)).body;
    expect(wrongSide("counter.gems", namesIn(setup))).toBe("This app has no counter.gems.");
    expect(namesIn(setup).map(({ value }) => value)).toEqual(expect.arrayContaining(["amount", "counter.energy", "balance.coins", "streak.days", "goal.first-puzzle", "tier.weekly"]));
    expect(namesIn(setup).map(({ value }) => value)).not.toContain("level.coins"); // A currency without levels.
    expect(actionsOf(setup)).toEqual(["puzzle", "spin"]);
    expect(setup).toMatchObject({ counters: [{ held: false }], rules: [{ held: false, tried: null }, { tried: null }], leagues: [{ held: false, public: false }] });

    expect((await v1(app.key, "POST", "/events", { player: "player-one", occurred_at: now(), actions: [{ name: "puzzle", amount: 2 }] }, { "Idempotency-Key": "rules" })).status).toBe(200);
    // The list of events names what the player did.
    expect((await api(ann, "GET", `/${app.id}/events`)).body.events[0]).toMatchObject({ player: "player-one", scores: [], actions: [{ name: "puzzle", amount: 2 }] });
    setup = (await api(ann, "GET", at)).body;
    expect(setup).toMatchObject({ counters: [{ held: true }], rules: [{ tried: null }, { tried: { times: 1, last_at: expect.any(String) } }], leagues: [{ held: true }] });
    expect((await api(ann, "POST", `/${app.id}/players/progress`, { player: "player-one" })).body).toMatchObject({
      counters: [{ counter: "energy", value: 2, next_at: null }],
      leagues: [{ league: "weekly", name: "Bronze", place: 1, of: 1 }],
    });
    // Turned off as the page does it: what it saved, without what the page added.
    const { reads: _, held: __, tried: ___, ...rule } = setup.rules[0];
    expect((await api(ann, "POST", at, { rules: [{ ...rule, off: true }] })).body.saved).toBe(true);
    // Another app of the same person has none of it.
    const other = (await make(ann, "Empty rewards")).body.id;
    expect((await api(ann, "GET", `/${other}/setup`)).body).toMatchObject({ counters: [], rules: [], leagues: [] });
    await drop(ann, other);
  });

  it("lets only who may manage the app change how long a quiet guest stays", async () => {
    const at = `/${app.id}/setup`;
    const workspace = (await info(app.id)).workspace.id;
    const role = (name: Role) => env.DB.prepare("INSERT INTO member SELECT ?, id, ?, ? FROM user WHERE email = ? ON CONFLICT DO UPDATE SET role = excluded.role").bind(workspace, name, Date.now(), bob.email).run();
    for (const name of ["viewer", "member"] as const) {
      await role(name);
      for (const check of [true, false]) expect((await api(bob, "POST", at, { guest_days: 7, check })).body.error, name).toBe("not_allowed");
    }
    // Sent back as it is stored, a member may.
    expect((await api(bob, "GET", at)).body.guest_days).toBe(90);
    expect((await api(bob, "POST", at, { guest_days: 90 })).body.saved).toBe(true);
    await role("admin");
    expect((await api(bob, "POST", at, { guest_days: 6 })).status).toBe(400);
    expect((await api(bob, "POST", at, { guest_days: 30 })).body).toMatchObject({ saved: true, guest_days: { result: "changed" } });
    expect((await api(ann, "GET", at)).body.guest_days).toBe(30);
    await env.DB.prepare("DELETE FROM member WHERE workspace = ? AND user = (SELECT id FROM user WHERE email = ?)").bind(workspace, bob.email).run();
  });

  it("says in the listing how the public page words the setup, and nothing while the directory is closed", async () => {
    const at = `/${app.id}/listing`;
    expect((await api(ann, "GET", at)).body).toMatchObject({ open: false, sets: "" });
    await env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES ('directory', 'on') ON CONFLICT DO UPDATE SET value = 'on'").run();
    expect((await api(ann, "GET", at)).body).toMatchObject({ open: true, sets: expect.stringContaining("a daily streak") });
    await env.DB.prepare("UPDATE ops_setting SET value = 'off' WHERE name = 'directory'").run();
  });

  it("shows in the form what it can, and leaves a deeper condition as it is", () => {
    const one: Condition = ["counter.energy", ">=", 1];
    // What the form makes, it reads back.
    for (const when of [null, one, { all: [one, ["amount", "!=", -2]] }, { any: [one, { all: [one, one] }] }, { all: [{ any: [one] }] }] as (Condition | null)[]) {
      const shown = fromCondition(when)!;
      expect(toCondition(shown), JSON.stringify(when)).toEqual(when);
      if (when) expect(condition.safeParse(toCondition(shown)).success).toBe(true);
    }
    for (const deep of [{ not: one }, { all: [{ not: one }] }, { all: [{ any: [{ all: [one] }] }] }] as Condition[]) expect(fromCondition(deep), JSON.stringify(deep)).toBeNull();
    // An effect keeps the app that it goes to, which the form has no field for.
    for (const effect of [{ add: "energy", amount: -1 }, { set: "energy", to: 0 }, { act: "spin", amount: "amount" as const, app: "A".repeat(16) }, { tell: "won" }]) expect(toEffect(fromEffect(effect))).toEqual(effect);
    const counters = [{ key: "energy" }];
    expect(fitsThen(fromEffect({ add: "energy", amount: 1 }), counters)).toBe(true);
    expect(fitsThen(fromEffect({ add: "gems", amount: 1 }), counters)).toBe(false);
    expect(fitsThen(fromEffect({ act: "spin", amount: 0 }), counters)).toBe(false);
  });

  it("makes a test app with the same setup, moves its clock and starts it again", async () => {
    for (const path of ["clock", "clock/reset"]) {
      const res = await api(ann, "POST", `/${app.id}/${path}`, path === "clock" ? { forward_minutes: 60 } : { reset: true });
      expect([res.status, res.body.error], path).toEqual([409, "not_a_test_app"]);
    }
    const { id } = (await api(ann, "POST", `/${app.id}/test`, { test: true })).body;
    expect((await api(ann, "POST", `/${app.id}/test`, { test: true })).body).toEqual({ id });
    expect(await info(app.id)).toMatchObject({ test_app: id });
    const test = await info(id);
    expect(test).toMatchObject({ name: "Rewards (test)", test_of: { id: app.id, name: "Rewards" }, ahead: 0 });
    expect(test.boards.map((board: { key: string }) => board.key)).toEqual(["daily", "best"]);
    expect((await api(ann, "GET", `/${id}/setup`)).body.goals).toMatchObject([{ key: "first-puzzle", held: false }]);

    expect((await api(ann, "POST", `/${id}/clock`, { forward_minutes: 1440 })).body).toEqual({ now: expect.any(String), ahead_minutes: 1440 });
    expect((await info(id)).ahead).toBe(86_400_000);
    const list = (await api(ann, "GET", "")).body.apps;
    expect(list.find((one: { id: string }) => one.id === id)).toMatchObject({ test: true, ahead: 86_400_000 });
    expect(list.find((one: { id: string }) => one.id === app.id)).not.toHaveProperty("test");
    expect((await api(ann, "POST", `/${id}/clock/reset`, { reset: true })).body).toEqual({ now: expect.any(String), ahead_minutes: 0 });
    expect((await info(id)).ahead).toBe(0);
    await drop(ann, app.id); // The test app goes with it.
    expect((await api(ann, "GET", `/${id}`)).status).toBe(404);
  });

  it("lets our own page frame an embed for its preview, and no other page without the website on the key", async () => {
    const one = await newApp(ann, "Preview");
    await api(ann, "POST", `/${one.id}/boards`, { boards: [{ ...BOARDS[1], public: true }] });
    const { key } = (await api(ann, "POST", `/${one.id}/public-keys`, { name: "site", origins: [] })).body;
    const framed = async (from?: string) => /frame-ancestors ([^;]+)/.exec((await worker(`${SITE}/embed/${key}/best`, { headers: from ? { "Sec-Fetch-Site": from } : {} })).headers.get("Content-Security-Policy")!)![1];
    expect(await framed("same-origin")).toBe("'self'");
    for (const from of ["cross-site", "same-site", undefined]) expect(await framed(from)).toBe("'none'");
    await drop(ann, one.id);
  });
});

describe("templates, what would change, the simulator, one studio and a league group", () => {
  const cat = new Person("cat@scoreroost.test");
  let app: Awaited<ReturnType<typeof newApp>>;
  let other: Awaited<ReturnType<typeof newApp>>;
  const role = async (name: Role) => {
    const { workspace } = (await api(cat, "GET", `/${app.id}`)).body;
    await env.DB.prepare("INSERT INTO member SELECT ?, id, ?, ? FROM user WHERE email = ? ON CONFLICT DO UPDATE SET role = excluded.role").bind(workspace.id, name, Date.now(), bob.email).run();
    return () => env.DB.prepare("DELETE FROM member WHERE workspace = ? AND user = (SELECT id FROM user WHERE email = ?)").bind(workspace.id, bob.email).run();
  };
  const setupOf = async (id: string) => (await api(cat, "GET", `/${id}/setup`)).body;
  const hasIn = async (id: string) => ({ ...(await setupOf(id)), boards: (await api(cat, "GET", `/${id}`)).body.boards });
  const results = (said: Record<string, unknown>) => Object.values(said).flatMap((list) => (Array.isArray(list) ? list.map((one: { result: string }) => one.result) : []));
  const send = (key: string, id: string, actions: { name: string; amount?: number }[], player = "player-one") =>
    v1(key, "POST", "/events", { player, occurred_at: now(), actions }, { "Idempotency-Key": id });
  const template = (key: string) => TEMPLATES.find((one) => one.key === key)!.setup;

  beforeAll(async () => {
    await cat.signIn();
    studio.set(cat, (await api(cat, "GET", "")).body.workspaces[0].id);
    app = await newApp(cat, "Templates", false);
    other = await newApp(cat, "Second game", false);
  });

  it("saves every template from the page, and again beside itself with other keys, so that nothing is overwritten", async () => {
    const at = `/${app.id}/setup`;
    for (const { key, setup } of TEMPLATES) {
      const has = await hasIn(app.id);
      const use = clashesOf(setup, has).filter(({ list }) => list === "currencies").map((clash) => clash.key);
      const sent = withKeys(setup, {}, use);
      const checked = (await api(cat, "POST", at, { ...sent, check: true })).body;
      expect(results(checked).every((result) => result === "created"), `${key}: ${JSON.stringify(checked)}`).toBe(true);
      expect((await api(cat, "POST", at, sent)).body.saved, key).toBe(true);
    }
    const before = await hasIn(app.id);
    // A second copy of each, with every key new: what names a key follows it, so the server takes it and creates only.
    for (const { key, setup } of TEMPLATES) {
      const clashes = clashesOf(setup, before);
      expect(clashes.length, key).toBeGreaterThan(0);
      const use = clashes.filter(({ list }) => list === "currencies").map((clash) => clash.key);
      const sent = withKeys(setup, Object.fromEntries(clashes.map((clash) => [`${clash.list} ${clash.key}`, `${clash.key}-2`])), use);
      expect(clashesOf(sent, before), key).toEqual([]);
      const checked = (await api(cat, "POST", at, { ...sent, check: true })).body;
      expect(checked.error, `${key}: ${JSON.stringify(checked)}`).toBeUndefined();
      expect(results(checked).every((result) => result === "created"), key).toBe(true);
    }
    // A check writes nothing.
    expect(await hasIn(app.id)).toEqual(before);
  });

  it("follows a new key into conditions, effects and what a goal gives", () => {
    const energy = withKeys(template("energy"), { "counters energy": "stamina", "rules spend-energy": "spend" });
    expect(energy.counters).toMatchObject([{ key: "stamina" }]);
    expect(energy.rules).toMatchObject([{ key: "spend", on: "level_started", when: ["counter.stamina", ">", 0], do: [{ add: "stamina", amount: -1 }] }]);
    expect(withKeys(template("season-pass"), { "currencies coins": "gems" }).goals![0]!.gives).toEqual([{ currency: "gems", amount: 50 }]);
    // Paying into the app's own currency leaves the template's one out, and the goals still name it.
    const kept = withKeys(template("season-pass"), {}, ["coins"]);
    expect([kept.currencies, kept.goals![0]!.gives]).toEqual([[], [{ currency: "coins", amount: 50 }]]);
    const deep = { rules: [{ key: "r", title: "R", on: "a", when: { any: [{ not: ["tier.l", ">", "goal.g"] as [string, ">", string] }, { all: [["streak.s", "=", "amount"] as [string, "=", string]] }] }, do: [{ set: "c", to: 0 }] }] };
    expect(withKeys(deep, { "leagues l": "l2", "goals g": "g2", "streaks s": "s2", "counters c": "c2" }).rules).toMatchObject([
      { when: { any: [{ not: ["tier.l2", ">", "goal.g2"] }, { all: [["streak.s2", "=", "amount"]] }] }, do: [{ set: "c2", to: 0 }] },
    ]);
  });

  it("counts the last events with the setup of now and with the draft, and saves nothing", async () => {
    const id = other.id;
    await api(cat, "POST", `/${id}/setup`, { currencies: [{ key: "coins", title: "Coins", earn: [{ on: "puzzle", each: 5 }] }] });
    for (const n of [1, 2]) expect((await send(other.key, `replay-${n}`, [{ name: "puzzle" }])).status).toBe(200);
    const before = await setupOf(id);
    const said = await api(cat, "POST", `/${id}/setup`, { currencies: [{ key: "coins", title: "Coins", earn: [{ on: "puzzle", each: 8 }] }], check: true, replay: true });
    expect(said.body.replay).toMatchObject({ events: 2, players: 1, now: { points: [{ currency: "coins", amount: 10, players: 1 }] }, then: { points: [{ currency: "coins", amount: 16, players: 1 }] } });
    expect(await setupOf(id)).toEqual(before);
    expect((await api(cat, "POST", `/${id}/players/progress`, { player: "player-one" })).body.currencies).toMatchObject([{ balance: 10 }]);
  });

  it("runs made-up players on a test app only, with the right to change the app", async () => {
    const run = { days: 3, players: [{ name: "casual", plays: 100, actions: [{ name: "puzzle", times: 2 }] }] };
    const live = await api(cat, "POST", `/${other.id}/simulate`, run);
    expect([live.status, live.body.error]).toEqual([409, "not_a_test_app"]);
    const test = (await api(cat, "POST", `/${other.id}/test`, { test: true })).body.id as string;
    const undo = await role("member");
    const said = await api(bob, "POST", `/${test}/simulate`, run);
    expect(said.body).toMatchObject({ players: [{ name: "casual", days: [{ day: 1, balances: { coins: 10 } }, { day: 2 }, { day: 3, balances: { coins: 30 } }] }], warnings: expect.any(Array) });
    await undo();
    // The draft of the API is no part of the page, and no player is left behind.
    expect((await api(cat, "POST", `/${test}/simulate`, { ...run, setup: {} })).status).toBe(400);
    expect((await api(cat, "GET", `/${test}/events`)).body).toEqual({ events: [], today: null }); // The clock of a test app is not that of the counts.
    await drop(cat, test);
  });

  it("lets only who may manage the app choose the apps that may send actions, of its own workspace only", async () => {
    const at = `/${app.id}/setup`;
    const undo = await role("member");
    for (const studio_from of [[], [other.id]]) expect((await api(bob, "POST", at, { studio_from })).body.error).toBe("not_allowed");
    await undo();
    // An app of somebody else is as unknown as one that does not exist.
    const theirs = await newApp(ann, "Not yours", false);
    for (const id of [theirs.id, "AAAAAAAAAAAAAAAA"]) expect((await api(cat, "POST", at, { studio_from: [id] })).body).toMatchObject({ error: "unknown_app", app: id });
    await drop(ann, theirs.id);
    expect((await api(cat, "POST", at, { studio_from: [other.id] })).body).toMatchObject({ saved: true, studio_from: { result: "changed" } });
    expect((await setupOf(app.id)).studio_from).toEqual([other.id]);
    // A member may not replace a rule that reaches another app either: they could not put it back.
    const send = { key: "send-on", title: "Send on", on: "puzzle", do: [{ act: "spin", amount: 1, app: other.id }] };
    const own = { ...send, do: [{ tell: "won" }] };
    expect((await api(cat, "POST", at, { rules: [send] })).body.saved).toBe(true);
    const back = await role("member");
    expect((await api(bob, "POST", at, { rules: [own] })).body.error).toBe("not_allowed");
    expect((await api(bob, "POST", at, { rules: [{ ...own, key: "mine" }] })).body.saved).toBe(true);
    await back();
    expect((await api(cat, "POST", at, { rules: [own] })).body.saved).toBe(true);
    expect((await api(cat, "POST", at, { studio_from: [] })).status).toBe(200);
  });

  it("shows an app by its name in a rule's words, and says when it is gone", async () => {
    const rule = { key: "send", title: "Send", on: "puzzle", do: [{ act: "spin", amount: 1, app: app.id }] };
    expect((await api(cat, "POST", `/${other.id}/setup`, { rules: [rule] })).body.saved).toBe(true);
    const [{ reads }] = (await setupOf(other.id)).rules;
    expect(reads).toContain(`the app \`${app.id}\``);
    expect(named(reads, [app.id], () => "Chess")).toContain("in the app `Chess`");
    expect(named(reads, [app.id], () => undefined)).toContain("in an app that is gone");
    expect(named(reads, [app.id], () => "Ch`ess")).toContain("the app `Ch'ess`");
  });

  it("shows whether a player said yes to the other games, and says it again when they are deleted", async () => {
    const at = `/${other.id}/players`;
    expect((await api(cat, "POST", `${at}/find`, { player: "player-one" })).body).not.toHaveProperty("studio");
    expect((await v1(other.key, "PUT", "/players/player-one/studio", { on: true })).status).toBe(200);
    expect((await api(cat, "POST", `${at}/find`, { player: "player-one" })).body.studio).toBe(true);
    expect((await api(cat, "POST", `${at}/delete`, { player: "player-one" })).body).toEqual({ deleted: true, studio: true });
  });

  it("shows the group of a player's league, to a viewer too, and only of this app", async () => {
    await api(cat, "POST", `/${other.id}/setup`, { leagues: [{ key: "weekly", title: "Weekly", on: "win", tiers: ["Bronze", "Silver"] }] });
    for (const [player, amount] of [["player-a", 3], ["player-b", 1]] as const) expect((await send(other.key, player, [{ name: "win", amount }], player)).status).toBe(200);
    const undo = await role("viewer");
    const said = await api(bob, "POST", `/${other.id}/players/league`, { player: "player-b", league: "weekly" });
    expect(said.body).toMatchObject({ league: "weekly", name: "Bronze", place: 2, of: 2, list: [{ place: 1, player: "player-a", score: 3 }, { place: 2, player: "player-b", score: 1 }] });
    await undo();
    // The same person's other app has no such league, and nobody has this id.
    const elsewhere = await api(cat, "POST", `/${app.id}/players/league`, { player: "player-b", league: "weekly" });
    expect([elsewhere.status, elsewhere.body.error]).toEqual([404, "unknown_league"]);
    const nobody = await api(cat, "POST", `/${other.id}/players/league`, { player: "nobody", league: "weekly" });
    expect([nobody.status, nobody.body.error]).toEqual([404, "no_player"]);
  });
});

/** A board that the game itself sends to, as the limits ask for it. */
const OPEN = { key: "open", title: "Open", mode: "best", most: 1000, run_code: true, least_seconds: 5, unchecked: true };

/** Bob joins Ann's workspace with a role. The function that comes back takes him out again. */
async function joins(app: string, role: Role) {
  const { workspace } = (await api(ann, "GET", `/${app}`)).body;
  await env.DB.prepare("INSERT INTO member SELECT ?, id, ?, ? FROM user WHERE email = ? ON CONFLICT DO UPDATE SET role = excluded.role").bind(workspace.id, role, Date.now(), bob.email).run();
  return () => env.DB.prepare("DELETE FROM member WHERE workspace = ? AND user = (SELECT id FROM user WHERE email = ?)").bind(workspace.id, bob.email).run();
}

describe("player names, and boards that the game sends to", () => {
  it("lets only an owner or an admin turn names on or off and change the mark, and a member saves what stays", async () => {
    const app = await newApp(ann, "Marks", false);
    const leaves = await joins(app.id, "member");
    const saves = async (who: Person, path: "setup" | "boards", body: object) => (await api(who, "POST", `/${app.id}/${path}`, body)).status;
    const coins = [{ key: "coins", title: "Coins" }];

    // Off and unmarked, sent back as they are: nothing changes.
    expect(await saves(bob, "setup", { names: false, currencies: coins })).toBe(200);
    expect(await saves(bob, "boards", { boards: [{ key: "open", title: "Open", mode: "best", unchecked: false }] })).toBe(200);
    for (const body of [{ names: true }, { names: true, check: true }, { boards: [OPEN] }, { boards: [{ ...OPEN, key: "new" }], check: true }]) expect(await saves(bob, "setup", body), JSON.stringify(body)).toBe(403);
    expect(await saves(bob, "boards", { boards: [OPEN] })).toBe(403);
    expect(await saves(bob, "boards", { boards: [{ ...OPEN, key: "new" }], check: true })).toBe(403);

    expect(await saves(ann, "setup", { names: true, boards: [OPEN] })).toBe(200);
    // As it stands.
    expect(await saves(bob, "setup", { names: true, boards: [OPEN] })).toBe(200);
    expect(await saves(bob, "setup", { currencies: coins, check: true })).toBe(200);
    expect(await saves(bob, "boards", { boards: [OPEN] })).toBe(200);
    // With the mark left out, which keeps it. A new title is a change, so it is not a member's.
    expect(await saves(bob, "boards", { boards: [{ ...OPEN, unchecked: undefined }] })).toBe(200);
    expect(await saves(bob, "boards", { boards: [{ ...OPEN, unchecked: undefined, title: "New title" }] })).toBe(403);
    for (const body of [{ names: false }, { boards: [{ ...OPEN, unchecked: false }] }]) expect(await saves(bob, "setup", body), JSON.stringify(body)).toBe(403);
    expect(await saves(bob, "boards", { boards: [{ ...OPEN, unchecked: false }] })).toBe(403);
    expect((await api(bob, "GET", `/${app.id}/setup`)).body.names).toMatchObject({ from: "server", number: "shared" });
    expect((await api(bob, "GET", `/${app.id}`)).body.boards.find(({ key }: { key: string }) => key === "open")).toMatchObject({ unchecked: true, title: "Open", reads: expect.stringContaining("can be faked") });

    // The mark comes beside `shown` on every read of the pages, and only on a marked board.
    for (const path of ["/boards/open/top", "/boards/open/buckets"]) expect((await api(bob, "GET", `/${app.id}${path}`)).body.unchecked, path).toBe(path.endsWith("top") ? true : undefined);
    expect((await api(bob, "POST", `/${app.id}/boards/open/find`, { player: "nobody" })).body.unchecked).toBe(true);
    expect((await api(bob, "GET", `/${app.id}/boards/best/top`)).body).not.toHaveProperty("unchecked");

    expect(await saves(ann, "setup", { names: false, boards: [{ ...OPEN, unchecked: false }] })).toBe(200);
    await leaves();
    await drop(ann, app.id);
  });

  it("lets only an owner or an admin change a board that the game sends to", async () => {
    const app = await newApp(ann, "Marked", false);
    const leaves = await joins(app.id, "member");
    const saves = async (who: Person, path: "setup" | "boards", body: object) => (await api(who, "POST", `/${app.id}/${path}`, body)).status;
    const stored = async () => (await api(ann, "GET", `/${app.id}`)).body.boards.find(({ key }: { key: string }) => key === "open");
    const full = { ...OPEN, archived: true, shown: { as: "time" as const, decimals: 2 } };
    expect(await saves(ann, "boards", { boards: [full] })).toBe(200);
    const before = await stored();

    // Sent back as it is stored, with every setting or with what stays left out: a member may.
    const { locked: _, reads: __, ...all } = (await api(bob, "GET", `/${app.id}`)).body.boards.find(({ key }: { key: string }) => key === "open");
    for (const board of [all, full, { ...full, archived: undefined, shown: undefined }]) expect(await saves(bob, "boards", { boards: [board] }), JSON.stringify(board)).toBe(200);
    expect(await saves(bob, "setup", { boards: [all] })).toBe(200);
    // Opened again, looser limits, another title or rule: not.
    for (const more of [{ archived: false }, { least_seconds: 1 }, { most: 1e15 }, { least: -5 }, { title: "Mine" }, { period: "day" }, { public: true }, { shown: undefined, run_code: true, list_from: 3 }]) {
      for (const path of ["boards", "setup"] as const) {
        expect(await saves(bob, path, { boards: [{ ...full, ...more }] }), `${path} ${JSON.stringify(more)}`).toBe(403);
        expect(await saves(bob, path, path === "setup" ? { boards: [{ ...full, ...more }], check: true } : { boards: [{ ...full, ...more }], check: true })).toBe(403);
      }
    }
    expect(await stored()).toEqual(before);
    // A board without the mark stays a member's.
    expect(await saves(bob, "boards", { boards: [{ key: "plain", title: "Plain", mode: "best" }] })).toBe(200);
    expect(await saves(ann, "boards", { boards: [{ ...full, archived: false }] })).toBe(200);
    await leaves();
    await drop(ann, app.id);
  });

  it("asks for the same right for a streak and an achievement that the game sends to", async () => {
    const app = await newApp(ann, "Marked goals", false);
    const leaves = await joins(app.id, "member");
    const saves = async (who: Person, body: object) => (await api(who, "POST", `/${app.id}/setup`, body)).status;
    const streak = { key: "mine", title: "Mine", on: "go" };
    const goal = { key: "ten", title: "Ten", steps: [{ on: "go", count: 10 }], starts: "2026-01-01T00:00:00.000Z" };
    expect(await saves(bob, { streaks: [streak], goals: [goal] })).toBe(200);
    for (const [list, one] of [["streaks", streak], ["goals", goal]] as const) {
      const marked = { ...one, unchecked: true };
      expect(await saves(bob, { [list]: [marked] }), list).toBe(403);
      expect(await saves(bob, { [list]: [marked], check: true }), list).toBe(403);
      expect(await saves(ann, { [list]: [marked] }), list).toBe(200);
      // As it stands a member may send it back. Any change, or the mark off, is for an owner or an admin.
      expect(await saves(bob, { [list]: [marked] }), list).toBe(200);
      for (const more of [{ unchecked: false }, { title: "New" }, { off: true }]) expect(await saves(bob, { [list]: [{ ...marked, ...more }] }), `${list} ${JSON.stringify(more)}`).toBe(403);
      // Left out, the mark stays, so a change without it is still theirs.
      expect(await saves(bob, { [list]: [one] }), list).toBe(200);
      expect(await saves(bob, { [list]: [{ ...one, title: "New" }] }), list).toBe(403);
      expect(await saves(ann, { [list]: [{ ...one, unchecked: false }] }), list).toBe(200);
      expect(await saves(bob, { [list]: [{ ...one, title: "New" }] }), list).toBe(200);
    }
    const saved = { streaks: [{ key: "a", unchecked: true, off: false }], goals: [{ key: "b", unchecked: true, off: true }] };
    expect(opensUp({ complete: true, streaks: [{ key: "a", unchecked: true }] } as never, saved as never)).toBe(false);
    expect(opensUp({ complete: true } as never, saved as never)).toBe(true); // Closes "a".
    await leaves();
    await drop(ann, app.id);
  });

  // Only an agent sends `complete`, and it closes and opens boards by what it leaves out: worker/mcp.ts.
  it("counts what `complete` closes or opens on a board that the game sends to", () => {
    const boards = [{ key: "on", unchecked: true, archived: false }, { key: "off", unchecked: true, archived: true }, { key: "plain", unchecked: false, archived: false }];
    const needs = (...sent: { key: string; archived?: boolean }[]) => opensUp({ complete: true, boards: sent }, { boards });
    expect(needs({ key: "on" }, { key: "off", archived: true })).toBe(false); // As they are, and the plain one is closed.
    expect(needs({ key: "on" })).toBe(false); // A board that is closed stays closed when it is left out.
    expect(needs()).toBe(true); // Closes "on".
    expect(needs({ key: "on" }, { key: "off" })).toBe(true); // Opens "off".
    expect(opensUp({ boards: [{ key: "off" }] }, { boards })).toBe(false); // Without `complete`, left out stays.
  });

  // The page needs no public key, so it would go around the right that a public key needs.
  it("lets only the owner and admins open a board's own page, in one step or in two", () => {
    const boards = [{ key: "shut" }, { key: "seen", public: true }, { key: "half", page: true }, { key: "open", public: true, page: true }];
    const needs = (board: { key: string; public?: boolean; page?: boolean }) => opensUp({ boards: [board] }, { boards });
    expect([{ key: "new", public: true, page: true }, { key: "shut", public: true, page: true }, { key: "seen", page: true }, { key: "half", public: true }].map(needs)).toEqual([true, true, true, true]);
    expect([{ key: "shut", page: true }, { key: "seen", public: true }, { key: "open", public: true, page: true }, { key: "open", page: false }, { key: "open", public: false }].map(needs)).toEqual([false, false, false, false, false]);
  });

  it("shows names to the developer, says how many were reported, and takes their answer", async () => {
    const app = await newApp(ann, "Named", false);
    const at = `/${app.id}/players`;
    const leagues = [{ key: "weekly", title: "Weekly", on: "win", tiers: ["Bronze"] }];
    expect((await api(ann, "POST", `/${app.id}/setup`, { names: true, leagues })).body.saved).toBe(true);
    const send = (player: string, score: number, more: object, id = player) =>
      v1(app.key, "POST", "/events", { player, occurred_at: now(), scores: [{ board: "best", score }], actions: [{ name: "win" }], ...more }, { "Idempotency-Key": id });
    expect((await (await send("p-named", 9, { name: "Kestrel" })).json<{ name: object }>()).name).toEqual({ result: "set" });
    await send("p-bare", 7, {});

    const find = async () => (await api(ann, "POST", `${at}/find`, { player: "p-named" })).body;
    const { handle, name, tag } = await find();
    expect([name, tag >= 1000]).toEqual(["Kestrel", true]);
    // The search takes the name with its number too, in any spelling, and another app's search finds nobody.
    expect((await api(ann, "POST", `${at}/find`, { name: `KESTREL#${tag}` })).body).toMatchObject({ players: [{ player: "p-named" }], more: false });
    // The first letters are enough, of a name and of an id, and a name is never taken for an id.
    expect((await api(ann, "POST", `${at}/find`, { name: "kes" })).body).toMatchObject({ players: [{ player: "p-named" }] });
    expect((await api(ann, "POST", `${at}/find`, { player: "p-" })).body.players.map((one: { player: string }) => one.player)).toEqual(["p-bare", "p-named"]);
    expect((await api(ann, "POST", `${at}/find`, { player: "Kestrel" })).body.error).toBe("no_player");
    expect((await api(ann, "POST", `${at}/find`, { name: "nobody" })).body).toEqual({ players: [], more: false });
    for (const body of [{ name: "a@b.test" }, { name: "Kestrel", player: "p-named" }, {}]) expect((await api(ann, "POST", `${at}/find`, body)).status).toBe(400);
    expect((await v1(app.key, "PUT", "/players/p-quiet", { name: "KESTREL", occurred_at: now() })).status).toBe(200);
    const both = (await api(ann, "POST", `${at}/find`, { name: "kestrel" })).body;
    expect({ ...both, players: both.players.sort((a: { player: string }, b: { player: string }) => (a.player < b.player ? -1 : 1)) }).toEqual({
      players: [expect.objectContaining({ player: "p-named", label: "Kestrel" }), expect.objectContaining({ player: "p-quiet", label: expect.stringMatching(/^KESTREL#\d+$/) })],
      more: false,
    });
    // The page of one says who else has the name. Kept for one, nobody new can take it, whatever the settings say.
    expect((await find()).shares_name).toMatchObject({ players: [{ player: "p-quiet" }], more: false });
    const keep = (body: object) => api(ann, "POST", `${at}/keep-name`, { player: "p-named", name: "Kestrel", on: true, ...body });
    expect((await keep({ name: "Other" })).body.error).toBe("name_changed");
    expect((await keep({ player: "gone" })).body.error).toBe("no_player");
    expect((await keep({})).body).toEqual({ on: true });
    expect((await find()).only_names).toEqual(["Kestrel"]);
    expect((await keep({ player: "p-quiet", name: "KESTREL" })).body.error).toBe("player_name_taken");
    expect(await (await v1(app.key, "PUT", "/players/p-late", { name: "K_estrel", occurred_at: now() })).json()).toMatchObject({ error: "player_name_taken" });
    expect((await keep({ on: false })).body).toEqual({ on: false });
    expect(await find()).not.toHaveProperty("only_names");
    // The list has the one without an event too, and who came last is first.
    const { players, next, ...counts } = (await api(ann, "GET", at)).body;
    expect([players.map((one: { player: string }) => one.player), next, counts]).toEqual([["p-quiet", "p-bare", "p-named"], null, { counts: { total: 3, new_today: 3, signed_in: 0, not_signed_in: 3 }, sources: [], ways: [] }]);
    expect(players[0]).toMatchObject({ name: "KESTREL", last_day: null });
    const one = (await api(ann, "GET", `${at}?limit=2`)).body;
    expect((await api(ann, "GET", `${at}?limit=2&from=${one.next}`)).body).toMatchObject({ players: [{ player: "p-named" }], next: null });
    await api(ann, "POST", `${at}/delete`, { player: "p-quiet" });
    const other = await newApp(ann, "Not named", false);
    expect((await api(ann, "POST", `/${other.id}/players/find`, { name: `Kestrel#${tag}` })).body.players).toEqual([]);
    const top = (await api(ann, "GET", `/${app.id}/boards/best/top`)).body.list;
    expect(top[0]).toMatchObject({ player: "p-named", name, tag });
    expect(Object.keys(top[1])).not.toEqual(expect.arrayContaining(["name"]));
    expect(top[1]).not.toHaveProperty("tag");
    expect((await api(ann, "POST", `/${app.id}/boards/best/find`, { player: "p-bare" })).body.list[0]).toMatchObject({ name, tag });
    expect((await api(ann, "POST", `${at}/league`, { player: "p-bare", league: "weekly" })).body.list).toContainEqual(expect.objectContaining({ player: "p-named", name, tag }));

    const reported = async () => (await api(ann, "GET", `/${app.id}`)).body.reported;
    expect(await reported()).toBeUndefined();
    await object(app.id).reportName(handle, name, room(1e9));
    expect(await reported()).toBe(1);
    expect((await api(ann, "GET", `${at}/reported`)).body).toEqual({ of: 1, list: [{ player: "p-named", name, tag, label: "Kestrel" }] });

    const decide = (decision: string, player = "p-named", read: string | undefined = undefined) => api(ann, "POST", `${at}/name`, { player, decision, name: read });
    expect([(await decide("keep")).status, (await decide("refuse")).status, (await decide("keep", "p-named", "Another")).status]).toEqual([400, 400, 409]); // Only what was read.
    expect((await decide("keep", "p-named", name)).body).toEqual({ name, stopped: false });
    expect(await reported()).toBeUndefined();
    const csv = (await api(ann, "GET", `/${app.id}/boards/best/csv`)).text.trimEnd().split("\n");
    expect([csv[0]!.endsWith(",name,tag"), csv[1]!.endsWith(`,Kestrel,${tag}`), csv[2]!.endsWith(",,")]).toEqual([true, true, true]);
    // The developer's own download has the name.
    expect((await api(ann, "GET", `/${app.id}/export`)).text).toContain('"name":"Kestrel"');
    const refused = async () => (await api(ann, "GET", `${at}/refused`)).body;
    expect(await refused()).toEqual({ list: [], more: false });
    expect((await decide("refuse", "p-named", name)).body).toEqual({ name: null, stopped: false });
    expect(await refused()).toEqual({ list: [{ player: "p-named", name, until: expect.any(String) }], more: false });
    expect((await decide("allow", "p-named", name)).body).toEqual({ name, stopped: false });
    expect(await refused()).toEqual({ list: [], more: false });
    expect((await decide("stop")).body).toEqual({ name: null, stopped: true });
    expect(await find()).toMatchObject({ no_name: true });
    expect(await find()).not.toHaveProperty("name");
    expect((await decide("allow")).body).toEqual({ name: null, stopped: false });
    expect([(await decide("keep", "nobody", "Ann")).status, (await decide("hide")).status]).toEqual([404, 400]);

    // The test app takes the switch with the setup, and no player.
    const test = (await api(ann, "POST", `/${app.id}/test`, { test: true })).body.id;
    expect((await api(ann, "GET", `/${test}/setup`)).body.names).toMatchObject({ from: "server", number: "shared" });
    expect((await api(ann, "GET", `/${test}/players/reported`)).body).toEqual({ of: 0, list: [] });
    await drop(ann, test);
    await drop(ann, app.id);
  });

  it("shows the teams of a board and of the app, and answers for a team's name", async () => {
    const app = await newApp(ann, "Clans");
    expect((await api(ann, "POST", `/${app.id}/setup`, { names: true, teams: { size: 5 }, boards: [{ key: "clans", title: "Clans", mode: "total", teams: true }] })).body.saved).toBe(true);
    expect((await v1(app.key, "PUT", "/teams/foxes", { name: "Red Foxes" })).status).toBe(200);
    expect((await v1(app.key, "PUT", "/teams/foxes/members/player-one", { role: "leader" })).status).toBe(200);
    await v1(app.key, "POST", "/events", { player: "player-one", occurred_at: now(), scores: [{ board: "clans", score: 9 }] }, { "Idempotency-Key": "clan" });
    expect((await api(ann, "GET", `/${app.id}/boards/clans/teams`)).body).toMatchObject({ of: 1, list: [{ place: 1, team: "foxes", name: "Red Foxes", members: 1, score: 9 }], next: null });
    expect((await api(ann, "GET", `/${app.id}/boards/best/teams`)).body.error).toBe("no_teams");
    expect((await api(ann, "GET", `/${app.id}/teams`)).body).toMatchObject({ teams: [{ team: "foxes", members: 1 }], next: null });
    const find = async (team: string) => api(ann, "POST", `/${app.id}/teams/find`, { team });
    expect((await find("foxes")).body).toMatchObject({ team: "foxes", players: [{ player: "player-one", role: "leader" }] });
    expect((await find("nobody")).status).toBe(404);
    expect((await api(ann, "POST", `/${app.id}/players/find`, { player: "player-one" })).body.team).toMatchObject({ team: "foxes", role: "leader" });
    const decide = async (decision: string) => (await api(ann, "POST", `/${app.id}/teams/name`, { team: "foxes", decision })).body;
    expect(await decide("stop")).toEqual({ name: null, stopped: true });
    expect((await find("foxes")).body).toMatchObject({ no_name: true });
    expect(await decide("allow")).toEqual({ name: null, stopped: false });
    await drop(ann, app.id);
  });

  it("counts and removes the guests that the game made, and puts them on the deleted list", async () => {
    const app = await newApp(ann, "Attacked"); // With two players of the server.
    expect((await api(ann, "POST", `/${app.id}/boards`, { boards: [OPEN] })).body.saved).toBe(true);
    const made: string[] = [];
    for (let i = 0; i < 51; i++) made.push(((await object(app.id).startGuest(room(100_000))) as { player: string }).player);
    const ask = (body: object) => api(ann, "POST", `/${app.id}/players/remove-made`, body);
    const hour = (ahead: number) => new Date(Date.now() + ahead * 3_600_000).toISOString();
    const asked = { from: hour(-1), to: hour(1) };
    const listed = () => count("deleted_player WHERE app = ?", app.id);
    const trail = () => count("trail WHERE app = ? AND what = 'player.remove_made (asked for)'", app.id);

    expect((await ask({ ...asked, check: true })).body).toEqual({ count: 51 });
    expect([await listed(), await trail()]).toEqual([0, 0]);
    expect((await ask({ from: hour(-3), to: hour(-2), check: false })).body).toEqual({ removed: 0, more: false });
    expect((await ask({ from: hour(1), to: hour(-1), check: false })).status).toBe(400);

    const first = await ask({ ...asked, check: false });
    expect(first.body).toEqual({ removed: 50, more: true });
    expect(first.text).not.toContain("open-"); // Counts only.
    expect((await ask({ ...asked, check: false })).body).toEqual({ removed: 1, more: false });
    expect(await listed()).toBe(51);
    expect(await trail()).toBe(3);
    const hash = await object(app.id).hashOf(made[0]!);
    expect(await count("deleted_player WHERE app = ? AND hash = ?", app.id, hash)).toBe(1);
    expect((await ask({ ...asked, check: true })).body).toEqual({ count: 0 });
    expect((await api(ann, "POST", `/${app.id}/players/find`, { player: "player-one" })).status).toBe(200);
    await drop(ann, app.id);
  });
});
