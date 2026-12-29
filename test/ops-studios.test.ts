import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { DAY, dateOf } from "../worker/app-object/store";
import { createApp } from "../worker/apps";
import type { OpsAppInfo, OpsAudit, OpsOverview, OpsPersonInfo, OpsStudioInfo, OpsStudios } from "../worker/contract";
import { deletePerson } from "../worker/deletion";
import { moveStudios } from "../worker/studio-state";
import { playerMailOf } from "../worker/player-mail";
import { Person, SITE, madeStudio, worker } from "./agent";
import { appNow } from "./room";

type Mail = { to: string; subject: string; text: string };
let sent: Mail[] = [];
let fails = false;
const boss = new Person("owner@scoreroost.test", false);

const all = async <T = Record<string, unknown>>(query: string, ...values: unknown[]) => (await env.DB.prepare(query).bind(...values).all<T>()).results;
const first = async <T = Record<string, unknown>>(query: string, ...values: unknown[]) => (await all<T>(query, ...values))[0];
const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const desk = async <T = any>(path: string, method = "GET", body?: unknown) => {
  const res = await boss.open(`/api/ops${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Origin: SITE, "Content-Type": "application/json" } });
  return { status: res.status, body: (await res.json()) as T };
};
/** The status and the code of an error, or only the status when it went well. */
const said = async (...asked: Parameters<typeof desk>) => {
  const { status, body } = await desk(...asked);
  return body.error ? [status, body.error] : [status];
};
const page = async (id: string) => (await desk<OpsStudioInfo>(`/studios/${id}`)).body;
const row = (id: string) => first("SELECT state, state_until, frozen, limits_json, logo FROM workspace WHERE id = ?", id);
const audited = (id: string) => all<{ what: string; detail: string }>("SELECT what, detail FROM ops_audit WHERE target = ? ORDER BY id", id).then((lines) => lines.map(({ what, detail }) => `${what}: ${detail}`));
const to = (email: string) => sent.filter((mail) => mail.to === email).map(({ subject }) => subject);

/** Somebody with a session, who can own a studio. */
async function person(id: string) {
  const email = `${id}@people.test`;
  await run(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, '', ?, 1, 0, 0)`, id, email);
  await run("INSERT INTO session (id, token, userId, expiresAt, createdAt, updatedAt) VALUES (?1, ?1, ?1, '2099-01-01', '2026-01-01', '2026-01-01')", id);
  return email;
}
const put = (ws: string, user: string, role: string) => run("INSERT INTO member VALUES (?, ?, ?, 1)", ws, user, role);
const app = async (ws: string, user = `owner of ${ws}`) => (await createApp(env.DB, { user, workspace: ws, role: "owner" }, "Game"))!;
const played = (id: string) => run("INSERT INTO usage_day (app, day, events, players, requests, rows_written, refused_json, storage, month_players) VALUES (?, ?, 7, 1, 1, 1, '{}', 1, 1)", id, dateOf(Date.now()));

let n = 0;
/** A studio of one test, with an owner whose mail we can read. */
async function made(name = "Night Owl") {
  const id = `ws-${++n}`;
  await madeStudio(id);
  await run("UPDATE workspace SET name = ?, created = ? WHERE id = ?", name, n, id);
  return { id, owner: `owner of ${id}`, email: `owner-of-ws-${n}@made.test` };
}
const alone = (id: string) => run("DELETE FROM member WHERE workspace = ? AND role = 'owner'", id);

beforeAll(() => boss.signIn());
beforeEach(() => {
  sent = [];
  fails = false;
  Object.assign(env, { MAIL_FROM: "sign-in@scoreroost.test", EMAIL: { send: async (mail: Mail) => (fails ? Promise.reject(new Error("no")) : void sent.push(mail)) } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("says to who is signed out only that, answers 404 to everybody but the owner of the service, and changes nothing", async () => {
  const { id } = await made();
  const ann = new Person("ann@scoreroost.test", false);
  await ann.signIn();
  await run("UPDATE member SET user = (SELECT id FROM user WHERE email = ?) WHERE workspace = ?", ann.email, id); // Also for her own studio.
  const before = [await row(id), await audited(id)];
  const calls: [string, string, unknown?][] = [
    ["GET", "/studios"],
    ["GET", "/studios?needs=1"],
    ["GET", `/studios/${id}`],
    ["PUT", `/studios/${id}/limits`, { apps: 20, most: {} }],
    ["PUT", `/studios/${id}/player-mail`, { on: true }],
    ["POST", `/studios/${id}/freeze`, { frozen: true }],
    ["POST", `/studios/${id}/offer`, { receiver: "x" }],
    ["DELETE", `/studios/${id}/offer`],
    ["POST", `/studios/${id}/owner`, { user: "x" }],
    ["DELETE", `/studios/${id}/pictures/x`],
    ["DELETE", `/studios/${id}`, { name: "Night Owl" }],
  ];
  for (const [method, path, body] of calls)
    for (const [send, answer] of [
      [(p: string, init: RequestInit) => worker(SITE + p, init), [401, { error: "signed_out", message: "Sign in first." }]],
      [(p: string, init: RequestInit) => ann.open(p, init as never), [404, { error: "not_found" }]],
    ] as const) {
      const res = await send(`/api/ops${path}`, { method, body: body ? JSON.stringify(body) : undefined, headers: { Origin: SITE, "Content-Type": "application/json" } });
      expect([res.status, await res.json()], `${method} ${path}`).toEqual(answer);
    }
  expect([await row(id), await audited(id)]).toEqual(before);
  // And the owner gets a 404 for a studio that is not there.
  for (const [method, path, body] of calls.slice(2)) expect((await desk(path.replace(id, "nope"), method, body)).status, `${method} ${path}`).toBe(404);
});

it("lists the studios, 50 on a page and the newest first, and shows one with all that belongs to it", async () => {
  const { id, owner, email } = await made();
  const game = await app(id);
  await played(game.id);
  await person("list-admin");
  await put(id, "list-admin", "admin");
  await run("UPDATE workspace SET created = 9e12, limits_json = '{\"apps\":20}' WHERE id = ?", id);
  await env.DB.batch(Array.from({ length: 50 }, (_, i) => env.DB.prepare("INSERT INTO workspace (id, name, created) VALUES (?1, ?1, ?2)").bind(`old-${i}`, 8e12 + i)));
  const one = (await desk<OpsStudios>("/studios")).body;
  expect(one.studios).toHaveLength(50);
  expect(one.studios[0]).toEqual({ id, name: "Night Owl", created: 9e12, state: "active", state_until: null, frozen: false, owner: email, apps: 1, people: 2, events: 7, waits: null });
  expect((await desk<OpsStudios>(`/studios?before=${one.next}`)).body.studios[0]).toMatchObject({ id: "old-0", owner: null });
  await run("DELETE FROM workspace WHERE id GLOB 'old-*'");

  expect(await page(id)).toMatchObject({
    id,
    stopped: null,
    may_end: false,
    warned: null,
    gives: { apps: 100 },
    own: { apps: 20, most: {} },
    offer: null,
    members: [{ user: owner, email, role: "owner", frozen: false }, { user: "list-admin", email: "list-admin@people.test", role: "admin" }],
    list: [{ id: game.id, name: "Game", events: 7 }],
    pictures: [],
    trail: [{ by: "developer", what: "app.create", target: game.id, studio: 0 }],
  });
  const { studios } = (await desk<OpsPersonInfo>("/people/list-admin")).body;
  expect(studios).toEqual([{ id, name: "Night Owl", state: "active", frozen: false, role: "admin" }]);
});

it("finds what waits for us, and puts it on the overview with the page of the studio", async () => {
  const [back, over, quiet, lone, fine] = [await made("Back"), await made("Over"), await made("Quiet"), await made("Lone"), await made("Fine")];
  const now = Date.now();
  const closing = (id: string, until: number | null) => run("UPDATE workspace SET state = 'closing', state_until = ? WHERE id = ?", until, id);
  await alone(back.id);
  await closing(back.id, null);
  await played((await app(over.id)).id);
  await person("over-admin");
  for (const { id } of [over, quiet]) {
    await alone(id);
    await put(id, "over-admin", "admin");
    await closing(id, now - 1000);
  }
  await alone(lone.id);
  // A studio with an owner waits for nobody, whatever its state says.
  const owned = await made("Owned");
  await played((await app(owned.id)).id);
  await closing(owned.id, now - 1000);

  const { studios } = (await desk<OpsStudios>("/studios?needs=1")).body;
  expect(studios.map(({ name, waits }) => [name, waits])).toEqual([["Lone", "alone"], ["Over", "played"], ["Back", "back"]]);
  expect(await said("/studios?needs=2")).toEqual([400, "bad_request"]);
  const { needs } = (await desk<OpsOverview>("/overview")).body;
  expect(needs.filter(({ kind }) => kind === "studio").map(({ to }) => to).sort()).toEqual([back, over, lone].map(({ id }) => `/ops/studios/${id}`).sort());

  expect((await page(lone.id)).may_end).toBe(true);
  expect(await page(owned.id)).toMatchObject({ waits: null, may_end: false, owner: expect.any(String) });
  expect(await said(`/studios/${owned.id}`, "DELETE", { name: "Owned" })).toEqual([422, "studio_not_waiting"]);
  await run("UPDATE workspace SET state = 'active', state_until = NULL WHERE id = ?", owned.id);
  for (const [{ id }, name] of [[quiet, "Quiet"], [fine, "Fine"]] as const) expect(await said(`/studios/${id}`, "DELETE", { name })).toEqual([422, "studio_not_waiting"]);
  await run("UPDATE workspace SET state = 'active', state_until = NULL WHERE id IN (?, ?)", over.id, quiet.id);
  await run("DELETE FROM workspace WHERE id IN (?, ?)", back.id, lone.id);
});

it("has no way to give or end a plan", async () => {
  const { id } = await made();
  for (const path of [`/studios/${id}/plan`, `/studios/${id}/plan/end`]) expect((await desk(path, "POST", { plan: "studio", ends: null })).status, path).toBe(404);
  expect(await audited(id)).toEqual([]);
  expect(sent).toEqual([]);
});

it("writes an exception for one studio, and no number of its own goes over it", async () => {
  const { id } = await made();
  const old = await app(id);
  const other = await app((await made()).id);
  const said = { apps: 5, most: { rows_written: 9000 } };
  expect((await desk(`/studios/${id}/limits`, "PUT", said)).body).toEqual(said);
  expect((await page(id)).own).toEqual(said);
  // A higher number of the studio's own changes nothing, and no other studio feels it.
  await run("UPDATE workspace SET own_limits = ? WHERE id = ?", JSON.stringify({ rows_written: { n: 50_000, per: "day" } }), id);
  expect((await appNow(old.id)).room).toMatchObject({ rows: 8100, level: "studio" });
  expect((await appNow(other.id)).room.rows).toBeGreaterThan(8100);
  await desk(`/studios/${id}/limits`, "PUT", { apps: null, most: {} });
  expect((await row(id))!.limits_json).toBe(null);
  for (const body of [{ apps: -1, most: {} }, { apps: 1 }, { apps: null, most: { rows_written: -1 } }, { apps: null, most: { mails: 1 } }]) expect((await desk(`/studios/${id}/limits`, "PUT", body)).status).toBe(400);
  expect(await audited(id)).toEqual(['workspace.limits: limits none to {"apps":5,"most":{"rows_written":{"n":9000,"per":"day"}}}', 'workspace.limits: limits {"apps":5,"most":{"rows_written":{"n":9000,"per":"day"}}} to none']);
});

it("lets one studio send codes to players, writes each change down once, and needs no yes for the owner's own", async () => {
  const { id } = await made();
  expect(await page(id)).toMatchObject({ player_mail: false, player_mail_free: false, player_mail_from: "shared" });
  await run("INSERT INTO ops_setting (name, value) VALUES ('player_mail_from', 'codes@play.example')");
  expect((await page(id)).player_mail_from).toBe("own");
  await run("DELETE FROM ops_setting WHERE name = 'player_mail_from'");
  expect(await playerMailOf(env, id)).toBe("no_yes");
  for (const on of [true, true]) expect((await desk(`/studios/${id}/player-mail`, "PUT", { on })).body).toEqual({ on });
  expect([(await page(id)).player_mail, await playerMailOf(env, id)]).toEqual([true, "ready"]);
  await desk(`/studios/${id}/player-mail`, "PUT", { on: false });
  expect(await playerMailOf(env, id)).toBe("no_yes");
  expect(await audited(id)).toEqual(["workspace.player_mail: codes to players on", "workspace.player_mail: codes to players off"]);
  for (const body of [{}, { on: 1 }, { on: true, more: 1 }]) expect((await desk(`/studios/${id}/player-mail`, "PUT", body)).status).toBe(400);
  expect((await desk("/studios/nobody/player-mail", "PUT", { on: true })).body.error).toBe("studio_gone");
  await run("UPDATE member SET user = (SELECT id FROM user WHERE email = ?) WHERE workspace = ? AND role = 'owner'", env.OPS_ROOT_EMAIL, id);
  expect([(await page(id)).player_mail_free, await playerMailOf(env, id)]).toEqual([true, "ready"]);
});

it("keeps the stop of a studio apart from the freeze of its owner", async () => {
  const [{ id }, other] = [await made(), await made("Other")];
  await person("two-studios");
  await run("UPDATE member SET user = 'two-studios' WHERE workspace IN (?, ?)", id, other.id);
  const stop = (frozen: boolean) => said(`/studios/${id}/freeze`, "POST", { frozen });
  const freeze = (frozen: boolean) => said("/people/two-studios/freeze", "POST", { frozen });
  const stopped = async () => Promise.all([id, other.id].map(async (ws) => (await page(ws)).stopped));

  // Both in one millisecond, which a moment alone could not tell apart.
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
  expect(await freeze(true)).toEqual([200]);
  expect(await stopped()).toEqual(["owner", "owner"]);
  expect(await stop(true)).toEqual([200]);
  expect(await stopped()).toEqual(["itself", "owner"]);
  // Not opened under a frozen owner: it goes back to their freeze.
  expect((await desk(`/studios/${id}/freeze`, "POST", { frozen: false })).body).toEqual({ frozen: true });
  expect(await stopped()).toEqual(["owner", "owner"]);
  await stop(true);
  expect(await freeze(false)).toEqual([200]);
  expect(await stopped()).toEqual(["itself", null]);
  expect(await stop(false)).toEqual([200]);
  expect(await stopped()).toEqual([null, null]);
  expect(await audited(id)).toEqual([
    "workspace.freeze: frozen with its owner to yes",
    "workspace.freeze: frozen yes to with its owner",
    "workspace.freeze: frozen with its owner to yes",
    "workspace.freeze: frozen yes to no",
  ]);
});

it("offers a studio to an admin and takes that offer back, and not one of the owner", async () => {
  const { id, email } = await made();
  const admin = await person("offer-admin");
  await put(id, "offer-admin", "admin");
  expect(await said(`/studios/${id}/offer`, "DELETE")).toEqual([404, "no_desk_offer"]);
  expect(await said(`/studios/${id}/offer`, "POST", { receiver: "nobody" })).toEqual([409, "no_receiver"]);
  expect(await said(`/studios/${id}/offer`, "POST", { receiver: "offer-admin" })).toEqual([200]);
  expect([to(email), to(admin)]).toEqual([["Do you still want your studio?"], ["You can become the owner of a studio"]]);
  const { offer } = await page(id);
  expect(offer).toMatchObject({ receiver: "offer-admin", desk: true });
  expect(offer!.until - offer!.from).toBe(30 * DAY);
  expect(await said(`/studios/${id}/offer`, "DELETE")).toEqual([200]);
  expect((await page(id)).offer).toBe(null);
  expect(await audited(id)).toEqual(["workspace.offer: offer none to offer-admin", "workspace.offer: offer offer-admin to none"]);
  await run("INSERT INTO handover VALUES (?, 'offer-admin', ?, 1, 9e15)", id, `owner of ${id}`);
  expect(await said(`/studios/${id}/offer`, "DELETE")).toEqual([404, "no_desk_offer"]);
});

it("makes an owner for a studio that has none, by the rules of a handover", async () => {
  const back = await made();
  await alone(back.id);
  await run("UPDATE workspace SET state = 'closing', state_until = NULL WHERE id = ?", back.id);
  const email = await person("new-owner");
  await put(back.id, "new-owner", "viewer");
  await run("INSERT INTO frozen_person VALUES ('new-owner', 1)");
  const by = (body: object, ws = back.id) => said(`/studios/${ws}/owner`, "POST", body);
  expect(await by({ user: "new-owner" })).toEqual([409, "cannot_own"]);
  await run("DELETE FROM frozen_person");
  const stranger = await person("stranger");
  expect(await by({ user: "stranger" })).toEqual([404, "no_person"]); // By the id only somebody who is in it.
  expect(await by({ email: "nobody@people.test" })).toEqual([404, "no_person"]);
  await run("UPDATE workspace SET frozen = 1 WHERE id = ?", back.id);
  expect(await by({ user: "new-owner" })).toEqual([403, "studio_frozen"]);
  await run("UPDATE workspace SET frozen = NULL WHERE id = ?", back.id);
  expect(await audited(back.id)).toEqual([]);

  expect(await by({ user: "new-owner" })).toEqual([200]);
  expect(await row(back.id)).toMatchObject({ state: "active", state_until: null });
  expect(await all("SELECT user, role FROM member WHERE workspace = ?", back.id)).toEqual([{ user: "new-owner", role: "owner" }]);
  expect(to(email)).toEqual(["You are the owner of a studio now"]);
  expect(await audited(back.id)).toEqual(["workspace.owner: owner none to new-owner"]);
  expect(await by({ email: stranger })).toEqual([409, "has_owner"]);

  // Also somebody who has a studio already, by their address.
  const second = await made();
  await alone(second.id);
  expect(await by({ email: ` ${email.toUpperCase()} ` }, second.id)).toEqual([200]);
  expect(await all("SELECT user, role FROM member WHERE workspace = ?", second.id)).toEqual([{ user: "new-owner", role: "owner" }]);
  const third = await made();
  await alone(third.id);
  expect(await by({ email: stranger }, third.id)).toEqual([200]);
  expect(JSON.stringify(await all("SELECT * FROM ops_audit"))).not.toContain("@");
});

it("deletes a studio that waits for us, also a stopped one, and mails everybody in it", async () => {
  const { id, email } = await made();
  const viewer = await person("end-viewer");
  await put(id, "end-viewer", "viewer");
  const game = await app(id);
  await played(game.id);
  expect(await said(`/studios/${id}`, "DELETE", { name: "Night Owl" })).toEqual([422, "studio_not_waiting"]);
  await run("UPDATE workspace SET state = 'closing', state_until = 1, frozen = 1 WHERE id = ?", id);
  expect(await said(`/studios/${id}`, "DELETE", { name: "Night Owl" })).toEqual([422, "studio_not_waiting"]); // With an owner it waits for nobody.
  await run("UPDATE member SET role = 'admin' WHERE workspace = ? AND role = 'owner'", id);
  expect(await said(`/studios/${id}`, "DELETE", { name: "Night" })).toEqual([422, "confirm_mismatch"]);
  expect(await said(`/studios/${id}`, "DELETE", { name: "Night Owl" })).toEqual([200]);
  expect([await row(id), await first("SELECT id FROM app WHERE id = ?", game.id)]).toEqual([undefined, undefined]);
  expect([to(email), to(viewer)]).toEqual([["A studio that you were in was deleted"], ["A studio that you were in was deleted"]]);
  expect(await audited(id)).toEqual(["workspace.delete: studio to deleted"]);
  expect(await said(`/studios/${id}`)).toEqual([404, "studio_gone"]);
});

it("takes a picture down and tells the owner, or the admins when there is none", async () => {
  const { id, email } = await made();
  const admin = await person("logo-admin");
  await put(id, "logo-admin", "admin");
  const game = await app(id);
  const picture = async (name: string, of: string | null) => {
    await env.FILES.put(`studios/${id}/${of ? `apps/${of}/` : ""}logo/${name}.png`, "x");
    await run("INSERT INTO picture VALUES (?, ?, ?, 'logo', 'image/png', 1, 'x', 1, NULL)", name, id, of);
    await run(`UPDATE ${of ? "app" : "workspace"} SET logo = ? WHERE id = ?`, name, of ?? id);
  };
  await picture("pic-studio", null);
  await picture("pic-app", game.id);
  expect((await page(id)).pictures).toEqual([{ id: "pic-studio", app: null, name: "Night Owl", shown: true, kind: "logo" }, { id: "pic-app", app: game.id, name: "Game", shown: true, kind: "logo" }]);
  const other = await made();
  expect(await said(`/studios/${other.id}/pictures/pic-studio`, "DELETE")).toEqual([404, "no_picture"]);
  expect((await desk(`/studios/${id}/pictures/pic-studio`, "DELETE")).body).toEqual({ mailed: true });
  expect([(await row(id))!.logo, await env.FILES.head(`studios/${id}/logo/pic-studio.png`)]).toEqual([null, null]);
  expect([to(email), to(admin)]).toEqual([["We took a logo of your studio down"], []]);
  await alone(id);
  await desk(`/studios/${id}/pictures/pic-app`, "DELETE");
  expect(to(admin)).toEqual(["We took a logo of your studio down"]);
  expect(JSON.stringify(sent)).not.toMatch(/pic-/);
  expect([await audited(id), await audited(game.id)]).toEqual([["picture.take_down: logo pic-studio to none"], ["picture.take_down: logo pic-app to none"]]);
  expect((await page(id)).pictures).toEqual([]);
  // A picture of a board or a reward is no logo.
  const third = await made();
  await env.FILES.put(`studios/${third.id}/icon/pic-icon.png`, "x");
  await run("INSERT INTO picture VALUES ('pic-icon', ?, ?, 'icon', 'image/png', 1, 'x', 1, NULL)", third.id, (await app(third.id)).id);
  expect((await desk(`/studios/${third.id}/pictures/pic-icon`, "DELETE")).body).toEqual({ mailed: true });
  expect(to(third.email)).toEqual(["We took a picture of your studio down"]);
  await run("DELETE FROM member WHERE workspace = ?", id);
});

it("tells the owner that we stopped a key, or the admins when there is none", async () => {
  const { id, email } = await made();
  const admin = await person("key-admin");
  await put(id, "key-admin", "admin");
  const game = await app(id);
  const stop = async (name: string) => {
    await run("INSERT INTO api_key (hash, app, prefix, name, kind, created) VALUES (?, ?, ?, ?, 'full', 1)", `hash-${name}`, game.id, `sr_sk_${name}`, name);
    expect((await desk(`/apps/${game.id}/keys/revoke`, "POST", { name, prefix: `sr_sk_${name}` })).body).toEqual({ revoked: true });
  };
  const words = "We stopped a secret key of your app";
  await stop("one");
  await vi.waitFor(() => expect(to(email)).toEqual([words]));
  expect(to(admin)).toEqual([]);
  await alone(id);
  await stop("two");
  await vi.waitFor(() => expect(to(admin)).toEqual([words]));
  await run("DELETE FROM member WHERE workspace = ?", id);
});

it("shows our own lines as ours, filters by who, and marks the studios", async () => {
  const { id } = await made();
  await run("INSERT INTO trail (workspace, who, what, time) VALUES (?, 'scoreroost', 'studio.warn', 1)", id); // As the daily job writes it.
  await desk(`/studios/${id}/limits`, "PUT", { apps: 9, most: {} });
  await app(id);
  const by = async (who: string) => (await desk<OpsAudit>(`/audit?workspace=${id}${who}`)).body.lines.map(({ by, what, studio }) => [by, what, studio]);
  expect((await by("")).map(([who]) => who).sort()).toEqual(["developer", "owner", "scoreroost"]);
  expect(await by("&by=scoreroost")).toEqual([["scoreroost", "studio.warn", 1]]);
  expect(await by("&by=owner")).toEqual([["owner", "workspace.limits", 1]]);
  expect(await by("&by=developer")).toEqual([["developer", "app.create", 0]]);
  // The person did this, and not the owner of the copy.
  await run("INSERT INTO ops_audit (what, target, detail, time) VALUES ('person.left', 'somebody', 'account to deleted', 1)");
  expect((await desk<OpsAudit>("/audit?by=developer")).body.lines).toContainEqual({ time: 1, by: "developer", who: null, what: "person.left", target: "somebody", studio: 0, name: null, you: false, detail: "account to deleted" });
  expect(await said("/audit?by=nobody")).toEqual([400, "bad_request"]);
});

it("shows an app whose studio has no owner", async () => {
  const { id } = await made();
  const game = await app(id);
  await alone(id);
  expect((await desk<OpsAppInfo>(`/apps/${game.id}`)).body).toMatchObject({ user: "", workspace: id });
});

it("leads each alert about a studio to its page", async () => {
  await run("DELETE FROM ops_alert");
  const played_ = await made();
  await played((await app(played_.id)).id);
  await alone(played_.id);
  await person("alert-admin");
  await put(played_.id, "alert-admin", "admin");
  await run("UPDATE workspace SET frozen = 1 WHERE id <> ?", played_.id);
  await run("UPDATE workspace SET state = 'closing', state_until = ?, warned = 1 WHERE id = ?", Date.now() - 1000, played_.id);
  expect(await moveStudios(env, Date.now())).toBe("1 still played");
  await run("UPDATE workspace SET frozen = NULL");
  const kept = await made();
  await env.BACKUPS.put(`deleted/person/${kept.owner}`, "done");
  await deletePerson(env, kept.owner);
  const texts = sent.filter(({ to }) => to === env.OPS_ROOT_EMAIL).map(({ text }) => text);
  for (const { id } of [played_, kept]) expect(texts.some((text) => text.endsWith(`On the desk: ${SITE}/ops/studios/${id}`)), id).toBe(true);
});
