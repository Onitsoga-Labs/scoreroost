import { env } from "cloudflare:workers";
import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppObject } from "../worker/app-object";
import { type Actor, PREFIX, addKey, createApp, createTestApp, hashOfKey, rotateKey } from "../worker/apps";
import type { Account, Apps, WorkspaceLine } from "../worker/contract";
import { deletePerson } from "../worker/deletion";
import type { Role } from "../worker/gate";
import { handover, offerFromDesk } from "../worker/handover";
import { runJob } from "../worker/jobs";
import { addPublicKey } from "../worker/public-keys";
import { moveStudios } from "../worker/studio-state";
import { Agent, Person, SITE, api, saidBy } from "./agent";
import { heldBack, turns, until } from "./wait";

const DAY = 86_400_000;
type Mail = { to: string; subject: string; text: string };
let mails: Mail[] = [];
const first = <T>(query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).first<T>();
const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const settle = () => turns(100);

beforeEach(async () => {
  await run("DELETE FROM verification");
  await run("DELETE FROM spend_day"); // Each test starts with a full day of mails.
  mails = [];
  Object.assign(env, { EMAIL: { send: async (sent: Mail) => void mails.push(sent) } });
});
afterEach(() => vi.restoreAllMocks());

const call = api("/api");
const said = saidBy("/api");

let n = 0;
/** Somebody who signed in and has no studio. */
const person = async (name: string, email = `${name}-${++n}@scoreroost.test`) => {
  const who = new Person(email, false);
  await who.signIn();
  return Object.assign(who, { id: (await first<{ id: string }>("SELECT id FROM user WHERE email = ?", email))!.id });
};
type Known = Awaited<ReturnType<typeof person>>;
const studio = async (owner: Person, name = "Night Owl") => (await call(owner, "POST", "/studios", { name })).body.id as string;
const put = (ws: string, who: Known, role: Role) => run("INSERT INTO member VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role", ws, who.id, role, Date.now());
/** A studio of Ann's, where Bob is an admin. */
const pair = async () => {
  const [ann, bob] = [await person("ann"), await person("bob")];
  const ws = await studio(ann);
  await put(ws, bob, "admin");
  return { ann, bob, ws };
};
const offer = (ws: string, from: Person, to: Known, name = "Night Owl") => said(from, "POST", `/studios/${ws}/handover`, { receiver: to.id, name });
const accept = (ws: string, who: Person) => said(who, "POST", `/studios/${ws}/handover/accept`, {});
/** How many studios a person owns. */
const owns = async (who: Known) => (await first<{ n: number }>("SELECT count(*) AS n FROM member WHERE user = ? AND role = 'owner'", who.id))!.n;
const line = async (ws: string, who: Person) => ((await call(who, "GET", "/apps")).body as Apps).workspaces.find(({ id }) => id === ws) as WorkspaceLine;
const row = (ws: string) => first<Record<string, unknown>>("SELECT state, state_until, warned FROM workspace WHERE id = ?", ws);
const roles = async (ws: string) => Object.fromEntries((await env.DB.prepare("SELECT user, role FROM member WHERE workspace = ?").bind(ws).all<{ user: string; role: string }>()).results.map(({ user, role }) => [user, role]));
const age = (who: Known, minutes: number) => run("UPDATE session SET createdAt = ? WHERE userId = ?", new Date(Date.now() - minutes * 60_000).toISOString(), who.id);
const lines = async (ws: string) => (await env.DB.prepare("SELECT who, what FROM trail WHERE workspace = ? ORDER BY id").bind(ws).all<{ who: string; what: string }>()).results.map(({ who, what }) => `${who} ${what}`);
const subjects = (to: Person) => mails.filter((mail) => mail.to === to.email).map(({ subject }) => subject);
const addSecret = async (workspace: string, user: string, app: Parameters<typeof addKey>[2], name: string) => {
  const key = `sr_sk_${randomBytes(32).toString("base64url")}`;
  await addKey(env.DB, { user, workspace, role: "admin" }, app, { name, prefix: key.slice(0, 12), hash: createHash("sha256").update(key).digest("hex") });
  return key.slice(0, 12);
};

const ROUTES: [method: string, path: string, body: (to: string) => object | undefined, admin: unknown[]][] = [
  ["GET", "", () => undefined, [403, "not_allowed"]],
  ["DELETE", "", () => ({ name: "Night Owl" }), [403, "not_allowed"]],
  ["POST", "/handover", (receiver) => ({ receiver, name: "Night Owl" }), [403, "not_allowed"]],
  ["DELETE", "/handover", () => undefined, [404, "no_offer"]],
  ["POST", "/handover/accept", () => ({}), [404, "no_offer"]],
  ["POST", "/take", () => ({}), [409, "has_owner"]],
];

it("opens no route to a stranger, a member or a viewer, and none of the owner's to another admin", async () => {
  expect([...new Set(handover.routes.filter(({ method }) => method !== "ALL").map(({ method, path }) => `${method} ${path === "/" ? "" : path}`))].sort()).toEqual(ROUTES.map(([method, path]) => `${method} ${path}`).sort());
  const { ann, bob, ws } = await pair();
  const cat = await person("cat");
  expect(await offer(ws, ann, bob)).toEqual([200]);
  const before = [await roles(ws), await row(ws), await lines(ws), await first("SELECT * FROM handover WHERE workspace = ?", ws)];
  for (const id of [ws, "nope"]) for (const [method, path, body] of ROUTES) expect(await said(cat, method, `/studios/${id}${path}`, body(bob.id)), `${method} ${path}`).toEqual([404, "no_workspace"]);
  for (const role of ["viewer", "member", "admin"] as const) {
    await put(ws, cat, role);
    for (const [method, path, body, admin] of ROUTES) {
      const expected = role === "admin" || path === "/handover" && method === "DELETE" ? admin : [403, "not_allowed"];
      expect(await said(cat, method, `/studios/${ws}${path}`, body(bob.id)), `${role} ${method} ${path}`).toEqual(expected);
    }
    expect((await line(ws, cat)).offer).toBe(null);
  }
  await run("DELETE FROM member WHERE user = ?", cat.id);
  expect([await roles(ws), await row(ws), await lines(ws), await first("SELECT * FROM handover WHERE workspace = ?", ws)]).toEqual(before);
  expect((await ann.open(`/api/studios/${ws}`, { method: "DELETE", body: JSON.stringify({ name: "Night Owl" }), headers: { Origin: "https://evil.test", "Content-Type": "application/json" } })).status).toBe(403);
});

describe("a handover", () => {
  it("moves the studio, and leaves the keys, apps and agents", async () => {
    const { ann, bob, ws } = await pair();
    const agent = new Agent("Ann's agent");
    await agent.ask(ann);
    const app = (await createApp(env.DB, { user: ann.id, workspace: ws, role: "owner" }, "Game"))!;
    await addSecret(ws, ann.id, app, "server");
    const held = () => env.DB.batch(["app", "api_key", "agent_studio"].map((table) => env.DB.prepare(`SELECT * FROM ${table}`))).then((all) => all.map(({ results }) => results));
    const before = await held();
    mails = [];
    // The desk let the studio of Ann send codes to players. That was no yes to Bob.
    const maySend = () => env.DB.prepare("SELECT player_mail FROM workspace WHERE id = ?").bind(ws).first<number>("player_mail");
    await env.DB.prepare("UPDATE workspace SET player_mail = 1 WHERE id = ?").bind(ws).run();

    expect(await offer(ws, ann, bob)).toEqual([200]);
    expect(await maySend()).toBe(1);
    const seen = { desk: false, receiver: bob.id, from: expect.any(Number), until: expect.any(Number) };
    expect([(await line(ws, ann)).offer, (await line(ws, bob)).offer]).toEqual([seen, seen]);
    const { from, until } = (await line(ws, bob)).offer!;
    expect(until - from).toBe(7 * DAY);
    expect(await accept(ws, bob)).toEqual([200]);

    expect(await roles(ws)).toEqual({ [ann.id]: "admin", [bob.id]: "owner" });
    expect(await row(ws)).toEqual({ state: "active", state_until: null, warned: null });
    expect(await maySend()).toBe(0);
    expect(await held()).toEqual(before);
    expect((await agent.use("get_status")).isError).toBe(false);
    expect((await line(ws, ann)).offer).toBe(null);
    expect(await accept(ws, bob)).toEqual([404, "no_offer"]);
    expect((await lines(ws)).slice(-3)).toEqual([`${ann.id} member.offer ${bob.id}`, `${bob.id} member.owner ${bob.id}`, `${bob.id} member.admin ${ann.id}`]);
    await settle();
    expect([subjects(bob), subjects(ann)]).toEqual([["You can become the owner of a studio"], ["Your studio has a new owner"]]);
    // Both can make another one.
    for (const who of [ann, bob]) expect(await said(who, "POST", "/studios", { name: "Two" })).toEqual([200]);
  });

  it("asks for the typed name, a fresh sign-in of both, and an admin", async () => {
    const { ann, bob, ws } = await pair();
    const cat = await person("cat");
    expect(await offer(ws, ann, bob, "night owl")).toEqual([422, "confirm_mismatch"]);
    await age(ann, 11);
    expect(await offer(ws, ann, bob)).toEqual([403, "sign_in_again"]);
    await age(ann, 9);
    expect(await offer(ws, ann, cat)).toEqual([409, "no_receiver"]); // Not in the studio.
    expect(await offer(ws, ann, ann)).toEqual([409, "no_receiver"]);
    for (const role of ["member", "viewer"] as const) {
      await put(ws, cat, role);
      expect(await offer(ws, ann, cat)).toEqual([409, "no_receiver"]);
    }
    await run("INSERT INTO frozen_person VALUES (?, 1)", bob.id);
    expect(await offer(ws, ann, bob)).toEqual([409, "no_receiver"]);
    await run("DELETE FROM frozen_person WHERE user = ?", bob.id);
    expect(await offer(ws, ann, bob)).toEqual([200]);
    await put(ws, cat, "admin");
    expect(await offer(ws, ann, cat)).toEqual([409, "offer_open"]);
    await age(bob, 11);
    expect(await accept(ws, bob)).toEqual([403, "sign_in_again"]);
    expect(await roles(ws)).toMatchObject({ [ann.id]: "owner" });
  });

  it("does not go through for a studio that we stop between the offer and the yes", async () => {
    const { ann, bob, ws } = await pair();
    await offer(ws, ann, bob);
    await run("UPDATE workspace SET frozen = 1 WHERE id = ?", ws);
    expect(await accept(ws, bob)).toEqual([403, "studio_frozen"]);
    expect((await line(ws, bob)).offer).toBe(null);
  });

  it("goes to a receiver who has a studio already, and they keep both", async () => {
    const { ann, bob, ws } = await pair();
    const own = await studio(bob);
    await offer(ws, ann, bob);
    expect(await accept(ws, bob)).toEqual([200]);
    expect([await owns(ann), await owns(bob)]).toEqual([0, 2]);
    await run("UPDATE workspace SET frozen = 1 WHERE id NOT IN (?, ?)", ws, own);
    await moveStudios(env, Date.now());
    for (const id of [ws, own]) expect(await row(id)).toMatchObject({ state: "active", state_until: null });
    await run("UPDATE workspace SET frozen = NULL");
  });


  it("does not use up the mails about the receiver's own account", async () => {
    const { ann, bob, ws } = await pair();
    for (let i = 0; i < 6; i++) {
      expect(await offer(ws, ann, bob)).toEqual([200]);
      await settle();
      await said(ann, "DELETE", `/studios/${ws}/handover`);
    }
    expect(subjects(bob)).toEqual(Array(2).fill("You can become the owner of a studio"));
    await studio(bob, "His own");
    await new Agent("Bob's agent").ask(bob, { studio: ws });
    await settle();
    expect(subjects(bob)).toContain("An agent can now change your apps");
  });

  it("ends with its 7 days, and when the receiver loses the role, the studio or the account", async () => {
    const { ann, bob, ws } = await pair();
    await offer(ws, ann, bob);
    await run("UPDATE handover SET expires = ? WHERE workspace = ?", Date.now() - 1, ws);
    expect(await accept(ws, bob)).toEqual([404, "no_offer"]);
    expect(await said(ann, "DELETE", `/studios/${ws}/handover`)).toEqual([404, "no_offer"]);
    expect((await line(ws, ann)).offer).toBe(null);
    expect(await offer(ws, ann, bob)).toEqual([200]); // The old one gives way.
    await call(ann, "PATCH", `/people/${ws}/members/${bob.id}`, { role: "member" });
    expect(await accept(ws, bob)).toEqual([403, "not_allowed"]);
    expect((await line(ws, bob)).offer).toBe(null);
    // The offer is gone, so another admin can get one at once, and the old one does not come back with the role.
    const carl = await person("carl");
    await put(ws, carl, "admin");
    await put(ws, bob, "admin");
    expect(await accept(ws, bob)).toEqual([404, "no_offer"]);
    expect(await offer(ws, ann, carl)).toEqual([200]);
    await said(ann, "DELETE", `/studios/${ws}/handover`);
    await call(ann, "DELETE", `/people/${ws}/members/${carl.id}`);
    expect(await offer(ws, ann, bob)).toEqual([200]);
    await run("INSERT INTO frozen_person VALUES (?, 1)", bob.id);
    expect(await accept(ws, bob)).toEqual([403, "frozen"]);
    await run("DELETE FROM frozen_person WHERE user = ?", bob.id);
    await call(ann, "DELETE", `/people/${ws}/members/${bob.id}`);
    expect(await accept(ws, bob)).toEqual([404, "no_workspace"]);
    await put(ws, bob, "admin"); // Back again: the old offer is gone.
    expect(await accept(ws, bob)).toEqual([404, "no_offer"]);
    expect(await roles(ws)).toEqual({ [ann.id]: "owner", [bob.id]: "admin" });
  });

  it("is stopped by the owner or the receiver", async () => {
    const { ann, bob, ws } = await pair();
    for (const who of [ann, bob]) {
      await offer(ws, ann, bob);
      expect(await said(who, "DELETE", `/studios/${ws}/handover`)).toEqual([200]);
      expect(await accept(ws, bob)).toEqual([404, "no_offer"]);
    }
  });

  it("leaves exactly one owner of two answers at once", async () => {
    for (let i = 0; i < 4; i++) {
      const { ann, bob, ws } = await pair();
      await offer(ws, ann, bob);
      const other = i % 2 ? () => accept(ws, bob) : () => said(ann, "DELETE", `/studios/${ws}/handover`);
      const both = i < 2 ? await Promise.all([accept(ws, bob), other()]) : (await Promise.all([other(), accept(ws, bob)])).reverse();
      expect(both.filter(([status]) => status === 200)).toHaveLength(1);
      const owner = i % 2 || both[0]![0] === 200 ? bob : ann;
      expect(Object.entries(await roles(ws)).filter(([, role]) => role === "owner")).toEqual([[owner.id, "owner"]]);
    }
  });

  it("keeps the old owner when the second step changes nothing", async () => {
    const { ann, bob, ws } = await pair();
    await offer(ws, ann, bob);
    const before = [await roles(ws), await row(ws), await lines(ws)];
    vi.spyOn(console, "error").mockImplementation(() => {});
    await run("CREATE TRIGGER no_new_owner BEFORE UPDATE ON member WHEN NEW.role = 'owner' BEGIN SELECT RAISE(IGNORE); END");
    try {
      expect((await call(bob, "POST", `/studios/${ws}/handover/accept`, {})).status).toBe(500);
    } finally {
      await run("DROP TRIGGER no_new_owner");
    }
    expect([await roles(ws), await row(ws), await lines(ws)]).toEqual(before);
    expect(await accept(ws, bob)).toEqual([200]);
  });
});

describe("an offer of our desk", () => {
  const ago = (ws: string, days: number) => run("UPDATE handover SET created = created - ?1, expires = expires - ?1 WHERE workspace = ?2", days * DAY, ws);

  it("gives the owner 14 days, and then the admin 30", async () => {
    const { ann, bob, ws } = await pair();
    expect(await offerFromDesk(env, ws, bob.id)).toBe(null);
    expect(await offerFromDesk(env, ws, bob.id)).toBe("offer_open");
    mails = mails.filter(({ to }) => [ann.email, bob.email].includes(to)); // One of the test before can still arrive.
    expect(mails.map(({ to, subject }) => [to, subject])).toEqual([[ann.email, "Do you still want your studio?"], [bob.email, "You can become the owner of a studio"]]);
    const { desk, from, until } = (await line(ws, ann)).offer!;
    expect([desk, until - from]).toEqual([true, 30 * DAY]);
    const day = new Date(from).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
    for (const { text } of mails) expect(text).toContain(day);
    const sides = async (who: Person) => (await call(who, "GET", "/account/copy")).body.handover_offers.map(({ side }: { side: string }) => side);
    expect([await sides(ann), await sides(bob)]).toEqual([["we made it to an admin, because you did not answer"], ["we made it to you, because the owner did not answer"]]);

    expect(await accept(ws, bob)).toEqual([409, "offer_early"]);
    await ago(ws, 13);
    expect(await accept(ws, bob)).toEqual([409, "offer_early"]);
    await ago(ws, 1);
    expect(await accept(ws, bob)).toEqual([200]);
    expect(await roles(ws)).toEqual({ [ann.id]: "admin", [bob.id]: "owner" });
  });


  it("is never there when the owner was not told, also when it is cut off", async () => {
    const { ann, bob, ws } = await pair();
    vi.spyOn(env.DB, "batch").mockRejectedValueOnce(new Error("D1 did not answer"));
    await expect(offerFromDesk(env, ws, bob.id)).rejects.toThrow("D1 did not answer");
    expect(await first("SELECT count(*) AS n FROM handover WHERE workspace = ?", ws)).toEqual({ n: 0 });
    expect([subjects(ann), subjects(bob)]).toEqual([["Do you still want your studio?"], []]);
    expect(await offerFromDesk(env, ws, bob.id)).toBe(null);
    await run("UPDATE workspace SET frozen = 1 WHERE id = ?", ws);
    expect(await offerFromDesk(env, ws, bob.id)).toBe("studio_frozen");
  });

  it("ends with an answer of the owner, also a late one", async () => {
    for (const days of [1, 20]) {
      const { ann, bob, ws } = await pair();
      await offerFromDesk(env, ws, bob.id);
      await ago(ws, days);
      expect(await said(ann, "DELETE", `/studios/${ws}/handover`)).toEqual([200]);
      await ago(ws, 14);
      expect(await accept(ws, bob)).toEqual([404, "no_offer"]);
      expect(await roles(ws)).toEqual({ [ann.id]: "owner", [bob.id]: "admin" });
    }
  });

  it("is not made for somebody else, or when the owner cannot be told", async () => {
    const { ann, bob, ws } = await pair();
    expect([await offerFromDesk(env, ws, ann.id), await offerFromDesk(env, ws, "nobody"), await offerFromDesk(env, "nope", bob.id)]).toEqual(["no_receiver", "no_receiver", "no_workspace"]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    Object.assign(env, { EMAIL: { send: async () => Promise.reject(new Error("down")) } });
    expect(await offerFromDesk(env, ws, bob.id)).toBe("owner_not_told");
    expect(await first("SELECT count(*) AS n FROM handover WHERE workspace = ?", ws)).toEqual({ n: 0 });
  });
});

it("lets one admin take a studio without an owner, also one who has a studio", async () => {
  const { ann, bob, ws } = await pair();
  const cat = await person("cat");
  await put(ws, cat, "admin");
  for (const who of [bob, cat]) await studio(who);
  const take = (who: Person) => said(who, "POST", `/studios/${ws}/take`, {});
  expect((await line(ws, bob)).owned).toBe(true);
  expect((await call(ann, "DELETE", "/account", { email: ann.email })).body).toEqual({ deleted: true });
  expect(await line(ws, bob)).toMatchObject({ owned: false, state: "closing", room: 0 });
  await age(bob, 11);
  expect(await take(bob)).toEqual([403, "sign_in_again"]);
  await age(bob, 1);
  const both = await Promise.all([take(bob), take(cat)]);
  expect(both).toContainEqual([200]);
  expect(both).toContainEqual([409, "has_owner"]);
  const owner = both[0]![0] === 200 ? bob : cat;
  expect(Object.entries(await roles(ws)).filter(([, role]) => role === "owner")).toEqual([[owner.id, "owner"]]);
  expect(await owns(owner)).toBe(2);
  expect(await row(ws)).toEqual({ state: "active", state_until: null, warned: null });
});

describe("the deletion of a studio", () => {
  /** Ann's studio with something in every table that a studio has. */
  const full = async () => {
    const { ann, bob, ws } = await pair();
    const [cat, dan] = [await person("cat"), await person("dan")];
    await put(ws, cat, "member");
    await put(ws, dan, "viewer");
    await new Agent("Ann's agent").ask(ann);
    const actor = { user: ann.id, workspace: ws, role: "owner" } as const;
    const app = (await createApp(env.DB, actor, "Game"))!;
    const test = await createTestApp(env, actor, app);
    if (!test || typeof test === "string" || "refused" in test) throw new Error("no test app");
    await addSecret(ws, ann.id, app, "server");
    await addPublicKey(env.DB, actor, app, { name: "web", origins: [] });
    await run("INSERT INTO outside_key (id, workspace, app, kind, ids_json, sealed, created) VALUES (?1 || '1', ?1, NULL, 'fcm', '{}', 'sealed', 1), (?1 || '2', ?1, ?2, 'web_push', '{}', 'sealed', 1)", ws, app.id);
    await offer(ws, ann, bob);
    for (const [day, players] of [["2026-10-01", 5], ["2026-11-01", 4], ["2026-11-02", 3]]) await run("INSERT INTO usage_day VALUES (?, ?, 1, 1, 1, ?, '{}', 1, 1, 0, 0, 0)", app.id, day, players);
    await run("INSERT INTO usage_day VALUES (?, '2026-11-01', 1, 1, 1, 50, '{}', 1, 1, 0, 0, 0)", test.id);
    await settle();
    mails = [];
    return { ann, bob, cat, dan, ws, app, test };
  };
  /** What D1 still says about it, but for the line of the person who deleted it. */
  const left = async ({ ws, app, test }: { ws: string; app: { id: string }; test: { id: string } }) => {
    const found: string[] = [];
    const { results } = await env.DB.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'").all<{ name: string }>();
    for (const { name } of results) for (const line of (await env.DB.prepare(`SELECT * FROM "${name}"`).all()).results) if ([ws, app.id, test.id].some((id) => JSON.stringify(line).includes(id))) found.push(`${name} ${"what" in line ? line.what : ""}`);
    return found;
  };

  it("says what goes, takes all of it, and tells everybody else", async () => {
    const all = await full();
    const { ann, bob, cat, dan, ws } = all;
    expect((await call(ann, "GET", `/studios/${ws}`)).body).toEqual({ apps: 1, players: 7, people: 4, fresh: true });
    expect(await said(ann, "DELETE", `/studios/${ws}`, { name: "Night" })).toEqual([422, "confirm_mismatch"]);
    await age(ann, 11);
    expect((await call(ann, "GET", `/studios/${ws}`)).body.fresh).toBe(false);
    expect(await said(ann, "DELETE", `/studios/${ws}`, { name: "Night Owl" })).toEqual([403, "sign_in_again"]);
    await age(ann, 1);
    await run("UPDATE workspace SET frozen = 1 WHERE id = ?", ws);
    expect(await said(ann, "DELETE", `/studios/${ws}`, { name: "Night Owl" })).toEqual([403, "studio_frozen"]);
    await run("UPDATE workspace SET frozen = NULL, state = 'closing' WHERE id = ?", ws);
    expect((await call(ann, "DELETE", `/studios/${ws}`, { name: "Night Owl" })).body).toEqual({ deleted: true });
    expect(await left(all)).toEqual([`trail workspace.delete ${ws}`]);
    expect(mails.map(({ to }) => to).sort()).toEqual([bob, cat, dan].map(({ email }) => email).sort());
    expect(mails[0]!.text).toContain('The studio "Night Owl" was deleted');
    expect(await said(ann, "POST", "/studios", { name: "New" })).toEqual([200]);
  });

  it("does not happen when somebody else became the owner, or we stopped the studio, at that moment", async () => {
    const batch = env.DB.batch.bind(env.DB);
    for (const change of ["UPDATE member SET role = iif(role = 'owner', 'admin', 'member') WHERE workspace = ?", "UPDATE workspace SET frozen = 1 WHERE id = ?"]) {
      const { ann, ws } = await pair();
      vi.spyOn(env.DB, "batch").mockImplementationOnce(async (statements) => {
        await run(change, ws);
        return batch(statements) as never;
      });
      expect(await said(ann, "DELETE", `/studios/${ws}`, { name: "Night Owl" }), change).toEqual([403, "not_allowed"]);
      expect((await row(ws))!.state).toBe("active");
    }
  });

  it("goes on after it stopped half way, and again when an older D1 comes back", async () => {
    const all = await full();
    const { ann, bob, ws } = all;
    const old = (await first<Record<string, unknown>>("SELECT * FROM workspace WHERE id = ?", ws))!;
    vi.spyOn(console, "error").mockImplementation(() => {});
    // The first stop is before the note in R2, the second one at an app.
    const stop = vi.spyOn(env.BACKUPS, "put").mockRejectedValueOnce(new Error("R2 did not answer"));
    expect((await call(ann, "DELETE", `/studios/${ws}`, { name: "Night Owl" })).status).toBe(500);
    stop.mockRestore();
    expect(await said(bob, "POST", `/studios/${ws}/handover/accept`, {})).toEqual([404, "no_workspace"]);
    // Nobody is in it who could stop a key, so the apps are closed too.
    expect((await env.DB.prepare("SELECT DISTINCT status FROM app WHERE workspace = ?").bind(ws).all()).results).toEqual([{ status: "deleting" }]);
    vi.spyOn(AppObject.prototype, "wipe").mockRejectedValueOnce(new Error("The object did not answer"));
    expect(await runJob(env, "finish_deletions", Date.now())).toBe(false);
    expect(await line(ws, ann)).toBe(undefined);
    expect(await runJob(env, "finish_deletions", Date.now())).toBe(true);
    expect(await left(all)).toEqual([`trail workspace.delete ${ws}`]);

    await run(`INSERT INTO workspace (${Object.keys(old)}) VALUES (${Object.keys(old).map(() => "?")})`, ...Object.values(old));
    await put(ws, ann, "owner");
    await put(ws, bob, "admin");
    // Her account was deleted after it. The studio does not go to its admins now.
    await env.BACKUPS.put(`deleted/person/${ann.id}`, "");
    mails = [];
    expect(await runJob(env, "finish_deletions", Date.now())).toBe(true);
    expect(await left(all)).toEqual([]);
    expect(subjects(bob)).toEqual([]);
  });
});

describe("the deletion of an account", () => {
  it("leaves a studio to its admins, and takes the ones that are alone or frozen", async () => {
    const { ann, bob, ws } = await pair();
    const [cat, dan] = [await person("cat"), await person("dan")];
    await put(ws, cat, "viewer");
    const app = (await createApp(env.DB, { user: ann.id, workspace: ws, role: "owner" }, "Game"))!;
    const prefix = await addSecret(ws, ann.id, app, "server");
    await run("UPDATE workspace SET warned = 7 WHERE id = ?", ws);
    await offerFromDesk(env, ws, bob.id);
    // One where only a viewer is in it, and one that we stopped, with an admin.
    for (const [id, frozen, who, role] of [["alone", null, cat, "viewer"], ["stopped", 5, dan, "admin"]] as const) {
      await run("INSERT INTO workspace (id, name, created, frozen) VALUES (?1, ?1, 1, ?2)", `${id}-${ws}`, frozen);
      await put(`${id}-${ws}`, ann, "owner");
      await put(`${id}-${ws}`, who, role);
    }
    const { studios } = (await call(ann, "GET", "/account")).body as Account;
    expect(Object.fromEntries(studios.map(({ id, then }) => [id, then]))).toEqual({ [ws]: { stays: true, apps: 1, people: 3 }, [`alone-${ws}`]: { stays: false, apps: 0, people: 2 }, [`stopped-${ws}`]: { stays: false, apps: 0, people: 2 } });
    mails = [];

    // It stops at the user's last rows, after the studios.
    const now = Date.now();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await run(`CREATE TRIGGER no_end BEFORE DELETE ON "user" BEGIN SELECT RAISE(ABORT, 'stopped'); END`);
    expect((await call(ann, "DELETE", "/account", { email: ann.email })).status).toBe(500);
    await run("DROP TRIGGER no_end");
    const closing = (await row(ws))!;
    expect(closing).toEqual({ state: "closing", state_until: expect.any(Number), warned: null });
    expect(Math.abs(Number(closing.state_until) - now - 30 * DAY)).toBeLessThan(60_000);
    expect(await runJob(env, "finish_deletions", Date.now())).toBe(true);
    expect(await first("SELECT count(*) AS n FROM user WHERE id = ?", ann.id)).toEqual({ n: 0 });
    expect(await row(ws)).toEqual(closing); // The second run gave no new 30 days.
    expect(await roles(ws)).toEqual({ [bob.id]: "admin", [cat.id]: "viewer" });
    expect((await env.DB.prepare("SELECT id FROM workspace WHERE id LIKE ?").bind(`%${ws}`).all()).results).toEqual([{ id: ws }]);
    expect(await first("SELECT count(*) AS n FROM handover WHERE workspace = ?", ws)).toEqual({ n: 0 });
    // Her key works on, and names her by the id.
    expect(await first("SELECT created_by, revoked FROM api_key WHERE prefix = ?", prefix)).toEqual({ created_by: null, revoked: null });
    expect(await lines(ws)).toContain(`${ann.id} workspace.no_owner`);

    expect([subjects(bob), subjects(cat), subjects(dan)]).toEqual([["A studio of yours needs a new owner"], ["A studio that you were in was deleted"], ["A studio that you were in was deleted"]]);
    const day = new Date(Number(closing.state_until)).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
    const { text } = mails.find(({ to }) => to === bob.email)!;
    expect(text).toContain(`We delete the studio on ${day}, with its apps and players,`);
    expect(text).not.toMatch(/\bplans?\b|\bfree\b|budget/i);
    expect(await said(bob, "POST", `/studios/${ws}/take`, {})).toEqual([200]);
  });

  it("takes every studio of a person that we stopped, at once", async () => {
    const { ann, ws } = await pair();
    await run("INSERT INTO frozen_person VALUES (?, 1)", ann.id);
    expect(((await call(ann, "GET", "/account")).body as Account).studios[0]!.then!.stays).toBe(false);
    expect((await call(ann, "DELETE", "/account", { email: ann.email })).status).toBe(200);
    expect(await row(ws)).toBe(null);
  });

  it("takes a studio whose only admin we stopped", async () => {
    const { ann, bob, ws } = await pair();
    await run("INSERT INTO frozen_person VALUES (?, 1)", bob.id);
    expect(((await call(ann, "GET", "/account")).body as Account).studios[0]!.then!.stays).toBe(false);
    await deletePerson(env, ann.id);
    expect(await row(ws)).toBe(null);
  });

  it("leaves a studio to the daily job when its last admin goes too, whatever the way", async () => {
    for (const way of ["leave", "account"]) {
      const { ann, bob, ws } = await pair();
      await deletePerson(env, ann.id);
      const { state_until } = (await row(ws))!;
      if (way === "leave") expect(await said(bob, "POST", `/people/${ws}/leave`)).toEqual([200]);
      else await deletePerson(env, bob.id);
      await run("UPDATE workspace SET frozen = iif(id = ?, NULL, 1)", ws);
      expect(await moveStudios(env, Number(state_until) - DAY)).toBe("nothing to do");
      expect(await moveStudios(env, Number(state_until))).toBe("1 deleted");
      expect(await row(ws)).toBe(null);
      await run("UPDATE workspace SET frozen = NULL");
    }
  });

  it("does not take a studio of somebody else with it when an older D1 comes back", async () => {
    const { ann, bob, ws } = await pair();
    const alone = `alone-${ws}`;
    await run("INSERT INTO workspace (id, name, created) VALUES (?1, ?1, 1)", alone);
    await put(alone, ann, "owner");
    const app = (await createApp(env.DB, { user: ann.id, workspace: ws, role: "owner" }, "Game"))!;
    const olds = [];
    for (const [table, column, id] of [["user", "id", ann.id], ["workspace", "id", ws], ["workspace", "id", alone]] as const) olds.push([table, (await first<Record<string, unknown>>(`SELECT * FROM "${table}" WHERE ${column} = ?`, id))!] as const);
    await offer(ws, ann, bob);
    expect(await accept(ws, bob)).toEqual([200]);
    await deletePerson(env, ann.id);
    expect(await row(alone)).toBe(null);

    // D1 as it was before Bob came in.
    await run("DELETE FROM member WHERE workspace = ?", ws);
    for (const [table, old] of olds) await run(`INSERT OR REPLACE INTO "${table}" (${Object.keys(old).map((name) => `"${name}"`)}) VALUES (${Object.keys(old).map(() => "?")})`, ...Object.values(old));
    for (const id of [ws, alone]) await put(id, ann, "owner");
    mails = [];
    for (let i = 0; i < 2; i++) expect(await runJob(env, "finish_deletions", Date.now())).toBe(true);
    expect(await first("SELECT 1 FROM user WHERE id = ?", ann.id)).toBe(null);
    expect(await row(alone)).toBe(null); // This one has a note.
    expect(await row(ws)).toMatchObject({ state: "closing", state_until: null });
    expect(await first("SELECT status FROM app WHERE id = ?", app.id)).toEqual({ status: "live" });
    expect(mails).toMatchObject([{ to: env.OPS_ROOT_EMAIL, subject: "ScoreRoost: a studio came back without its owner", text: expect.stringContaining(`Studio: ${ws}`) }]);
    // No job ends it.
    await run("UPDATE workspace SET frozen = iif(id = ?, NULL, 1)", ws);
    expect(await moveStudios(env, Date.now() + 25 * DAY)).toBe("nothing to do");
    await run("UPDATE workspace SET frozen = NULL");
  });

  it("does not take a studio with it that went to somebody else at that moment, and leaves none without an owner", async () => {
    for (let i = 0; i < 3; i++) {
      const { ann, bob, ws } = await pair();
      await offer(ws, ann, bob);
      // The giver goes, or the receiver.
      const [gone, stays] = i % 2 ? [bob, ann] : [ann, bob];
      await Promise.all([accept(ws, bob), deletePerson(env, gone.id)]);
      const now = (await row(ws))!;
      const owners = Object.entries(await roles(ws)).filter(([, role]) => role === "owner").map(([id]) => id);
      expect([now.state, owners]).toEqual(now.state === "active" ? ["active", [stays.id]] : ["closing", []]);
    }
  });

  it("lets no studio go to a person whose sessions are gone", async () => {
    const { ann, bob, ws } = await pair();
    await offer(ws, ann, bob);
    // The deletion of Bob's account ends his sessions while his yes is on its way.
    const batch = env.DB.batch.bind(env.DB);
    vi.spyOn(env.DB, "batch").mockImplementationOnce(async (statements) => {
      await run("DELETE FROM session WHERE userId = ?", bob.id);
      return batch(statements) as never;
    });
    expect(await accept(ws, bob)).toEqual([404, "no_offer"]);
    expect(await roles(ws)).toEqual({ [ann.id]: "owner", [bob.id]: "admin" });
  });
});

it("stops the keys that a person made in this studio when they are removed, if somebody asks for it", async () => {
  const { ann, bob, ws } = await pair();
  const other = await studio(bob, "His own");
  const app = (await createApp(env.DB, { user: ann.id, workspace: ws, role: "owner" }, "Game"))!;
  const his = (await createApp(env.DB, { user: bob.id, workspace: other, role: "owner" }, "His game"))!;
  const secret = await addSecret(ws, bob.id, app, "server");
  await addSecret(ws, ann.id, app, "hers");
  await addSecret(other, bob.id, his, "own");
  const old = await addSecret(ws, bob.id, app, "old");
  await run("UPDATE api_key SET revoked = 5 WHERE prefix = ?", old);
  const web = await addPublicKey(env.DB, { user: bob.id, workspace: ws, role: "admin" }, app, { name: "web", origins: [] });
  if (typeof web === "string") throw new Error(web);
  const works = async () => (await env.DB.prepare("SELECT name FROM api_key WHERE revoked IS NULL AND app IN (?1, ?2) UNION SELECT name FROM public_key WHERE revoked IS NULL AND app IN (?1, ?2) ORDER BY 1").bind(app.id, his.id).all<{ name: string }>()).results.map(({ name }) => name);
  const path = `/people/${ws}/members/${bob.id}`;

  expect((await call(ann, "GET", `${path}/keys`)).body).toEqual({
    keys: [
      { kind: "secret", app: app.id, app_name: "Game", name: "server", key: secret },
      { kind: "public", app: app.id, app_name: "Game", name: "web", key: web.key },
    ],
  });
  expect(await said(ann, "GET", `/people/${ws}/members/nobody/keys`)).toEqual([404, "no_member"]);
  // A broken body removes nobody, and a removal that is refused stops no key.
  expect((await ann.open(`/api${path}`, { method: "DELETE", body: "{", headers: { Origin: SITE, "Content-Type": "application/json" } })).status).toBe(400);
  expect(await said(bob, "DELETE", `/people/${ws}/members/${ann.id}`, { stop_keys: true })).toEqual([409, "last_owner"]);
  expect(await works()).toEqual(["hers", "own", "server", "web"]);
  expect((await call(ann, "DELETE", path)).body).toEqual({ removed: true });
  expect(await works()).toEqual(["hers", "own", "server", "web"]);
  // He is not in it any more, so nothing changes.
  expect(await said(ann, "DELETE", path, { stop_keys: true })).toEqual([404, "no_member"]);
  expect(await works()).toEqual(["hers", "own", "server", "web"]);

  await put(ws, bob, "admin");
  expect((await call(ann, "DELETE", path, { stop_keys: true })).body).toEqual({ removed: true });
  expect(await works()).toEqual(["hers", "own"]);
  expect((await lines(ws)).slice(-3)).toEqual([`${ann.id} key.revoke`, `${ann.id} public_key.revoke`, `${ann.id} member.remove ${bob.id}`]);
  expect(await first("SELECT revoked FROM api_key WHERE prefix = ?", old)).toEqual({ revoked: 5 });
});

describe("somebody who was removed", () => {
  const fresh = () => {
    const key = `sr_sk_${randomBytes(32).toString("base64url")}`;
    return { prefix: key.slice(0, PREFIX), hash: hashOfKey(key) };
  };
  const keys = async (app: string) => (await env.DB.prepare("SELECT name, prefix, revoked FROM api_key WHERE app = ?1 UNION ALL SELECT name, key, revoked FROM public_key WHERE app = ?1 ORDER BY 1").bind(app).all()).results;

  it("gets no key in with a call that began before", async () => {
    const { ann, bob, ws } = await pair();
    const app = (await createApp(env.DB, { user: ann.id, workspace: ws, role: "owner" }, "Game"))!;
    const removed: unknown[] = [];
    // The gate has passed once the route reads the body, and the studio of the app is asked last before that.
    const prepare = vi.spyOn(env.DB, "prepare");
    const body = heldBack({ name: "late", ...fresh(), kind: "full" }, async () => {
      await until(() => prepare.mock.calls.some(([query]) => /FROM app\b/.test(query)));
      await settle();
      removed.push((await call(ann, "DELETE", `/people/${ws}/members/${bob.id}`, { stop_keys: true })).body);
    });
    const res = await bob.open(`/api/apps/${app.id}/keys`, { method: "POST", body, headers: { Origin: SITE, "Content-Type": "application/json", "Sec-Fetch-Mode": "cors" } });
    expect([res.status, await res.json()]).toEqual([403, { error: "not_allowed", message: expect.any(String) }]);
    expect(removed).toEqual([{ removed: true }]);
    expect(await keys(app.id)).toEqual([]);
  });

  it("makes no key, turns none and stops none, in whatever way the call comes", async () => {
    const { ann, bob, ws } = await pair();
    const app = (await createApp(env.DB, { user: ann.id, workspace: ws, role: "owner" }, "Game"))!;
    const [his, old]: [Actor, ReturnType<typeof fresh>] = [{ user: bob.id, workspace: ws, role: "admin" }, fresh()];
    const turn = (overlap: boolean) => rotateKey(env.DB, his, app, { name: "server", prefix: old.prefix, new_prefix: next.prefix, hash: next.hash, overlap });
    const next = fresh();
    expect(await addKey(env.DB, his, app, { name: "server", ...old })).toMatchObject({ fresh: true });
    const before = await keys(app.id);
    for (const change of ["DELETE FROM member WHERE workspace = ? AND user = ?", "INSERT INTO member (role, created, workspace, user) VALUES ('member', 0, ?, ?)"]) {
      await run(change, ws, bob.id);
      for (const said of [await addKey(env.DB, his, app, { name: "more", ...fresh() }), await turn(false), await turn(true), await addPublicKey(env.DB, his, app, { name: "web", origins: [] })]) expect(said).toBe("not_allowed");
      expect(await keys(app.id)).toEqual(before);
    }
    await put(ws, bob, "admin");
    expect(await turn(false)).toMatchObject({ fresh: true, old_stops: null });
  });
});

it("names a studio in a mail without anything that a mail program makes a link of", async () => {
  const { ann, bob, ws } = await pair();
  await call(ann, "PATCH", `/people/${ws}`, { name: "Win at https://evil.test/$& now" });
  expect(await offer(ws, ann, bob, "Win at https://evil.test/$& now")).toEqual([200]);
  await settle();
  const { text } = mails.find(({ to }) => to === bob.email)!;
  expect(text).toContain('"Win at https evil test & now"');
  expect(text).not.toMatch(/evil\.|\/|\{/);
});
