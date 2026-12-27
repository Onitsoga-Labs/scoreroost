import { env, exports } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dateOf } from "../worker/app-object/store";
import { type App, createApp } from "../worker/apps";
import { JOBS, runJob } from "../worker/jobs";
import { plainName } from "../worker/mail";
import { moveStudios } from "../worker/studio-state";
import { CALLS } from "../worker/wire";
import { madeStudio, secretFor } from "./agent";

const restore = Object.values(import.meta.glob<string>("../docs/RESTORE.md", { query: "?raw", import: "default", eager: true }))[0]!;
const WRANGLER = Object.values(import.meta.glob<string>("../wrangler.jsonc", { query: "?raw", import: "default", eager: true }))[0]!;
const DAY = 86_400_000;
const T0 = Date.parse("2027-03-01T03:15:00Z");
type Mail = { to: string; subject: string; text: string };
const post = { sent: [] as Mail[], fails: (_: Mail) => false };
let now = T0;

const first = <T>(query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).first<T>();
const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const go = (time: number) => (now = time, vi.setSystemTime(time));
/** The daily job at `days` after the start. */
const job = (days: number) => (go(T0 + days * DAY), moveStudios(env, now));
type Row = { state: string; state_until: number | null; warned: number | null };
const row = (id: string) => first<Row>("SELECT state, state_until, warned FROM workspace WHERE id = ?", id);
/** What people got. An alert to our desk is no part of it: it goes out once in some hours, so it depends on the tests before. */
const toPeople = () => post.sent.filter(({ to }) => to !== env.OPS_ROOT_EMAIL);
const subjects = (to?: string) => toPeople().filter((mail) => !to || mail.to === to).map(({ subject }) => subject);
const set = (id: string, values: object) => run(`UPDATE workspace SET ${Object.keys(values).map((name) => `${name} = ?`).join(", ")} WHERE id = ?`, ...Object.values(values), id);
const admin = async (id: string, user: string) => {
  await run(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, '', ?1 || '@made.test', 1, 0, 0) ON CONFLICT DO NOTHING`, user);
  await run("INSERT INTO member VALUES (?, ?, 'admin', 1)", id, user);
};
/** A studio whose owner is gone, with one admin, that closes. */
const orphan = async (id: string, until: number | null, more: object = {}) => {
  await madeStudio(id);
  await admin(id, `${id}-admin`);
  await run("DELETE FROM member WHERE workspace = ? AND role = 'owner'", id);
  await set(id, { state: "closing", state_until: until, ...more });
};
const app = async (id: string, name = "Game") => (await createApp(env.DB, { user: `owner of ${id}`, workspace: id, role: "owner" }, name))!;
/** An app of a studio that nobody owns, which makes none itself. */
const appOf = async (id: string) => {
  await run("INSERT INTO app (id, workspace, name, jurisdiction, created) VALUES (?1, ?2, 'Game', 'eu', 1)", `${id}-game`, id);
  return { id: `${id}-game` } as App;
};
const used = (made: App, day: number, events: number) => run("INSERT INTO usage_day VALUES (?, ?, ?, 1, 1, 1, '{}', 1, 1, 0, 0, 0) ON CONFLICT DO UPDATE SET events = excluded.events", made.id, dateOf(day), events);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  go(T0);
  // No studio of the test before moves in this one.
  await run("UPDATE workspace SET frozen = 1");
  await run("DELETE FROM verification");
  await run("DELETE FROM ops_setting");
  await run("INSERT INTO ops_setting (name, value) VALUES ('sign_ups_per_day', '100')");
  Object.assign(post, { sent: [], fails: () => false });
  Object.assign(env, { EMAIL: { send: async (mail: Mail) => (post.fails(mail) ? Promise.reject(new Error("no")) : void post.sent.push(mail)) } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("leaves a studio alone that has an owner, whatever its state says", async () => {
  await madeStudio("kept");
  await admin("kept", "kept-admin");
  await set("kept", { state: "closing", state_until: T0 - 100 * DAY, warned: 1 });
  expect(await job(0)).toBe("nothing to do");
  expect(await row("kept")).toMatchObject({ state: "closing", warned: 1 });
  expect(post.sent).toEqual([]);
});

it("asks nobody who restores the database to look at a plan, or to give out a free studio", () => {
  expect(restore).toContain("Move studios each day");
  expect(restore).not.toMatch(/\bplans?\b|(other|their|each) free studio/i);
});

it("sends 30, 7 and 1 for a studio without an owner, also after 100 days without a run, and then deletes", async () => {
  await orphan("ladder", T0 + 40 * DAY);
  const { id } = await appOf("ladder");
  expect(await job(5)).toBe("nothing to do");
  expect(await job(10)).toBe("1 warned");
  expect(await row("ladder")).toMatchObject({ state_until: T0 + 40 * DAY, warned: 30 });
  expect(await job(10)).toBe("nothing to do"); // Twice.
  expect(await job(32)).toBe("nothing to do");
  // The job is away.
  for (const day of [140, 146]) expect([await job(day), await job(day)]).toEqual(["1 warned", "nothing to do"]);
  expect(await row("ladder")).toMatchObject({ state_until: T0 + 147 * DAY, warned: 1 });
  expect([await job(147), await job(147)]).toEqual(["1 deleted", "nothing to do"]);
  const all = ["Your studio is deleted in 30 days", "Your studio is deleted in 7 days", "Your studio is deleted in 1 day", "Your studio was deleted"];
  expect(subjects("ladder-admin@made.test")).toEqual(all);
  expect(subjects()).toEqual(all);
  for (const { text } of post.sent) expect(text).not.toMatch(/https?:|www\.|sign in|scoreroost\.test|\bplans?\b|\bfree\b/i);
  expect(await row("ladder")).toBe(null);
  expect(await first("SELECT 1 FROM app WHERE id = ?", id)).toBe(null);
  expect((await env.BACKUPS.list({ prefix: "deleted/studio/ladder" })).objects.map(({ key }) => key)).toContain("deleted/studio/ladder");
});

it("warns the admins of a studio without an owner, and one is enough", async () => {
  await orphan("pair", T0 + 30 * DAY);
  await admin("pair", "pair-b");
  post.fails = () => true;
  expect(await job(0)).toBe("1 not warned");
  post.fails = ({ to }) => to === "pair-admin@made.test";
  for (const day of [1, 24, 30]) expect(await job(day)).toBe("1 warned");
  expect(toPeople().map(({ to }) => to)).toEqual(Array(3).fill("pair-b@made.test"));
  expect(toPeople()[0]!.text).toContain("no owner");
  expect(await job(31)).toBe("1 deleted");

  // Nobody is left to warn, so it goes on its day, but not while it is played.
  await orphan("nobody", T0 + 33 * DAY);
  await run("DELETE FROM member WHERE workspace = 'nobody'");
  await used(await appOf("nobody"), now, 5);
  expect([await job(32), await job(33), await job(62)]).toEqual(["nothing to do", "1 still played", "1 deleted"]);
  expect(await row("nobody")).toBe(null);
});

it("moves the date and nothing else when no mail goes out, and tells our desk after a week", async () => {
  await orphan("deaf", T0);
  post.fails = ({ to }) => to !== env.OPS_ROOT_EMAIL;
  for (let day = 0; day < 6; day++) expect(await job(day)).toBe("1 not warned");
  expect(post.sent).toEqual([]);
  for (const day of [6, 7, 50]) {
    expect(await job(day)).toBe("1 not warned");
    expect(await row("deaf")).toMatchObject({ state: "closing", state_until: now + 30 * DAY, warned: null });
  }
  expect(post.sent.map(({ to, subject }) => [to, subject])).toContainEqual([env.OPS_ROOT_EMAIL, "ScoreRoost: our mails about a studio do not go out"]);
  expect(subjects()).toEqual([]);
  // The mails arrive again, and the warnings start.
  post.fails = () => false;
  expect(await job(60)).toBe("1 warned");
  expect(await row("deaf")).toMatchObject({ state_until: T0 + 90 * DAY, warned: 30 });
});

it("warns again before it deletes a studio whose last warning is old", async () => {
  await orphan("thawed", T0 + DAY, { warned: 7 });
  expect(await job(0)).toBe("1 warned");
  await set("thawed", { frozen: 1 });
  expect(await job(1)).toBe("nothing to do");
  await set("thawed", { frozen: null });
  post.fails = () => true; // A mail that fails here must not lead to the deletion either.
  expect(await job(200)).toBe("1 not warned");
  post.fails = () => false;
  post.sent = [];
  expect([await job(201), await job(202), await job(207), await job(208)]).toEqual(["1 warned", "nothing to do", "1 warned", "1 deleted"]);
  expect(subjects()).toEqual(["Your studio is deleted in 7 days", "Your studio is deleted in 1 day", "Your studio was deleted"]);
});

it("keeps a studio that is still played, and says so once a week with the id only", async () => {
  await orphan("played", T0, { name: "Secret Name", warned: 1 });
  await used(await appOf("played"), T0 - 2 * DAY, 1);
  for (let day = 0; day < 8; day++) expect(await job(day)).toBe("1 still played");
  expect(post.sent.map(({ to, subject }) => [to, subject])).toEqual(Array(2).fill([env.OPS_ROOT_EMAIL, "ScoreRoost: a studio should be deleted, and is still played"]));
  expect(post.sent[0]!.text).toContain("Studio: played");
  expect(JSON.stringify(post.sent)).not.toMatch(/Secret|made\.test/);
  expect(await row("played")).toMatchObject({ state: "closing", warned: 1 });
  // It was quiet for a month, and its last warning is old by then.
  post.sent = [];
  expect([await job(40), await job(46), await job(47)]).toEqual(["1 warned", "1 warned", "1 deleted"]);
  expect(subjects()).toEqual(["Your studio is deleted in 7 days", "Your studio is deleted in 1 day", "Your studio was deleted"]);
});

it("skips a stopped studio, and moves none while the setting is off", async () => {
  await orphan("still", T0, { warned: 1, frozen: 1 });
  await madeStudio("owned");
  await set("owned", { state: "closing", state_until: T0 + 50 * DAY, frozen: 1 });
  const before = [await row("still"), await row("owned")];
  expect(await job(1)).toBe("nothing to do");
  await set("still", { frozen: null });
  await set("owned", { frozen: null });
  await run("INSERT INTO ops_setting VALUES ('studio_moves', 'off')");
  expect(await job(1)).toBe("turned off");
  expect([await row("still"), await row("owned")]).toEqual(before);
  expect(post.sent).toEqual([]);
  await run("DELETE FROM ops_setting");
  expect(await job(1)).toBe("1 deleted");
});

it("sends one warning when two runs start at once", async () => {
  await orphan("both", T0);
  const said = await Promise.all([moveStudios(env, T0), moveStudios(env, T0)]);
  expect(said.sort()).toEqual(["1 warned", "another run is not done yet"]);
  expect(subjects()).toHaveLength(1);
});

it("goes on with the others when one fails, and then says so", async () => {
  for (const id of ["a-bad", "b-good"]) {
    await orphan(id, T0, { warned: 1 });
  }
  const put = vi.spyOn(env.BACKUPS, "put").mockRejectedValueOnce(new Error("R2 is down"));
  await expect(moveStudios(env, T0)).rejects.toThrow("R2 is down");
  put.mockRestore();
  expect(await row("b-good")).toBe(null);
  // The other job finds it by its state.
  expect(await row("a-bad")).toMatchObject({ state: "deleting" });
  expect(await runJob(env, "finish_deletions", T0)).toBe(true);
  expect(await row("a-bad")).toBe(null);
  expect(subjects()).toContain("Your studio was deleted");
  // The order of one night.
  expect(Object.entries(JOBS).filter(([, { cron }]) => cron === "15 3 * * *").map(([name]) => name)).toEqual(["clean", "logins", "finish_deletions", "studios", "steam_deleted"]);
  // The backups have a time of their own, and come back when one run was not enough.
  expect(JOBS.backup.cron).toBe("30 3-8 * * *");
  // And each time is one that Cloudflare calls us at.
  expect([...new Set(Object.values(JOBS).map(({ cron }) => cron))].filter((cron) => !WRANGLER.includes(`"${cron}"`))).toEqual([]);
});

it("writes a name so that no mail program makes a link of it", async () => {
  expect(plainName("Night Owl's 2nd & best")).toBe('"Night Owl\'s 2nd & best"');
  expect(plainName("Ночь, 夜")).toBe('"Ночь, 夜"');
  expect(plainName("Win at https://evil.example/x?a=1 or a@evil.example\nnow")).toBe('"Win at https evil example x a 1 or a evil example now"');
  expect(plainName("evil\u2024com \u202egpj <b>")).toBe('"evil com gpj b"');
  expect(plainName("...")).toBe('""');
});

it("takes every call with a secret key while a studio closes, but no change of the setup", async () => {
  await madeStudio("keys");
  const made = await app("keys");
  const key = await secretFor({ user: "owner of keys", workspace: "keys", role: "owner" }, made);
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await exports.default.fetch(`https://scoreroost.test/v1${path}`, { method, headers: { Authorization: `Bearer ${key}`, "Idempotency-Key": randomBytes(9).toString("hex") }, body: body === undefined ? undefined : JSON.stringify(body) });
    return [res.status, ((await res.json()) as { error?: string }).error];
  };
  const board = { boards: [{ key: "b", title: "B", mode: "best" }] };
  expect(await call("POST", "/boards", board)).toEqual([200, undefined]);
  const SETUP: [string, string, unknown?][] = [["POST", "/boards", board], ["POST", "/setup", {}], ["POST", "/webhooks", {}], ["POST", "/webhooks/x/new-secret"], ["PUT", "/profile", {}], ["PUT", "/gift-codes/press", {}], ["POST", "/gift-codes/press/codes", {}]];
  expect(Object.values(CALLS).filter(({ setup }) => setup)).toHaveLength(SETUP.length);
  for (const state of ["active", "closing", "deleting"]) {
    await set("keys", { state });
    const shut = state === "closing" || state === "deleting";
    for (const [method, path, body] of SETUP) expect((await call(method, path, body))[1] === "studio_closing", `${state} ${path}`).toBe(shut);
    const at = new Date(now).toISOString();
    expect(await call("POST", "/events", { player: "p", occurred_at: at, scores: [{ board: "b", score: 1 }] })).toEqual([200, undefined]);
    for (const path of ["/boards", "/setup", "/webhooks", "/boards/b/top", "/players/p"]) expect(await call("GET", path), path).toEqual([200, undefined]);
    expect(await call("DELETE", `/players/p?occurred_at=${at}`)).toEqual([200, undefined]);
    go(now + 60_000);
  }
  await set("keys", { frozen: 1 });
  expect(await call("POST", "/boards", board)).toEqual([403, "suspended"]);
});
