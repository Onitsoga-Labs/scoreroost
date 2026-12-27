import { env } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import { createApp } from "../worker/apps";
import { cleanD1 } from "../worker/jobs";
import { limitsOf } from "../worker/plans";
import { moveStudios } from "../worker/studio-state";
import { Person, SITE, madeStudio, studioOf } from "./agent";

const first = <T>(query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).first<T>();
const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const idOf = (who: Person) => env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(who.email).first<string>("id") as Promise<string>;
/** Somebody who signed in, and has no studio yet. */
const fresh = async (email: string) => {
  const who = new Person(email, false);
  await who.signIn();
  return who;
};
const make = async (who: Person, body: object = { name: "Night Owl" }) => {
  const res = await who.post("/api/studios", body);
  return [res.status, await res.json<{ id?: string; error?: string }>()] as const;
};
const why = async (...asked: Parameters<typeof make>) => (await make(...asked))[1].error;

beforeEach(() => run("DELETE FROM verification"));

it("makes no studio by itself, and lets a person without one use what needs none", async () => {
  const ann = await fresh("ann@scoreroost.test");
  for (const path of ["/api/me", "/api/account", "/api/account/copy", "/api/apps", "/api/people", "/api/agents"]) expect((await ann.open(path)).status, path).toBe(200);
  expect(await (await ann.open("/api/apps")).json()).toEqual({ apps: [], workspaces: [], invites: [] });
  expect(await (await ann.open("/api/people")).json()).toEqual({ workspaces: [] });
  expect((await ann.post("/api/people/invite", { code: "x".repeat(43) })).status).toBe(404);
  await fresh(ann.email); // In another browser.
  expect(await (await ann.post("/api/account/sign-out-others", {})).json()).toEqual({ ended: 1 });
  for (const body of [{ name: "Game" }, { name: "Game", workspace: "" }]) expect((await ann.post("/api/apps", body)).status).toBeGreaterThanOrEqual(400);
  expect(await first("SELECT (SELECT count(*) FROM workspace) AS studios, (SELECT count(*) FROM app) AS apps")).toEqual({ studios: 0, apps: 0 });
  // A line about the account has the person in the place of the studio.
  const me = await idOf(ann);
  expect((await env.DB.prepare("SELECT workspace, what FROM trail").all()).results).toEqual(["session.start", "session.start", "session.end_others"].map((what) => ({ workspace: me, what })));

  const [status, { id }] = await make(ann);
  expect(status).toBe(200);
  expect(await (await ann.open("/api/apps")).json()).toMatchObject({ workspaces: [{ id, name: "Night Owl", role: "owner", state: "active", most: 100, room: 100 }] });
  expect((await ann.post("/api/apps", { name: "Game", workspace: id })).status).toBe(200);
});

it("takes a name, and nothing else", async () => {
  const pia = await fresh("pia@scoreroost.test");
  for (const body of [{}, { name: "" }, { name: "x", plan: "free" }, { name: "x", plan: "studio" }, { name: "x", state: "active" }]) expect(await why(pia, body)).toBe("bad_request");
  expect(await first("SELECT count(*) AS n FROM member WHERE user = ?", await idOf(pia))).toEqual({ n: 0 });
  expect((await pia.open("/api/studios", { method: "POST", body: JSON.stringify({ name: "x" }), headers: { "Content-Type": "application/json", Origin: "https://evil.test" } })).status).toBe(403);
});

it("makes a second and a third studio, also two at once, and none of them starts to close", async () => {
  const bob = await fresh("bob@scoreroost.test");
  const both = await Promise.all([make(bob), make(bob)]);
  expect(both.map(([status]) => status)).toEqual([200, 200]);
  expect(await why(bob)).toBeUndefined();
  await moveStudios(env, Date.now());
  const { results } = await env.DB.prepare("SELECT state, state_until FROM workspace w JOIN member m ON m.workspace = w.id WHERE m.user = ? AND m.role = 'owner'").bind(await idOf(bob)).all();
  expect(results).toEqual(Array(3).fill({ state: "active", state_until: null }));
  for (const [, { id }] of both) expect((await bob.post("/api/apps", { name: "Game", workspace: id })).status).toBe(200);
});

it("makes 3 new studios a day for one inbox, whatever tag or dots it has", async () => {
  const fay = await fresh("fay.gray@gmail.com");
  expect(await why(fay)).toBeUndefined();
  for (const email of ["faygray+two@gmail.com", "f.a.y.gray@googlemail.com"]) expect(await why(await fresh(email)), email).toBeUndefined();
  expect(await make(fay)).toMatchObject([429, { error: "too_many_studios" }]);
  expect(await make(await fresh("faygray+x@gmail.com"))).toMatchObject([429, { error: "too_many_studios" }]);
  // Another inbox has its own count, and the counter names nobody.
  expect(await why(await fresh("fay.gray@scoreroost.test"))).toBeUndefined();
  const { results } = await env.DB.prepare("SELECT identifier FROM verification WHERE identifier LIKE 'studios:%'").all();
  expect(JSON.stringify(results)).not.toMatch(/fay|@/);
});

it("holds 100 apps in a studio, and no 101st", async () => {
  await madeStudio("full");
  const actor = { user: "owner of full", workspace: "full", role: "owner" } as const;
  await env.DB.batch(Array.from({ length: 99 }, (_, i) => env.DB.prepare("INSERT INTO app (id, workspace, name, jurisdiction, created) VALUES (?1, 'full', ?1, 'eu', 1)").bind(`full-${i}`)));
  expect(await createApp(env.DB, actor, "The 100th")).not.toBe(null);
  expect(await createApp(env.DB, actor, "The 101st")).toBe(null);
  expect(await first("SELECT count(*) AS n FROM app WHERE workspace = 'full'")).toEqual({ n: 100 });
});

it("counts new apps by the owner, over all their studios, who asks, and a deleted account", async () => {
  const email = "gil@scoreroost.test";
  const gil = await fresh(email);
  await make(gil);
  const actor = await studioOf(env.DB, await idOf(gil));
  await madeStudio("second", actor.user);
  const add = async (workspace: string, user = actor.user) => {
    const app = await createApp(env.DB, { user, workspace, role: "admin" }, "Again");
    await run("DELETE FROM app WHERE name = 'Again'");
    return !!app;
  };
  expect([await add(actor.workspace), await add("second"), await add("second", "somebody"), await add(actor.workspace)]).toEqual([true, true, true, true]);
  expect((await gil.open("/api/account", { method: "DELETE", body: JSON.stringify({ email }), headers: { Origin: SITE, "Content-Type": "application/json" } })).status).toBe(200);
  const back = await fresh("gil+new@scoreroost.test");
  await make(back);
  const again = await studioOf(env.DB, await idOf(back));
  expect([await add(again.workspace, again.user), await add(again.workspace, again.user)]).toEqual([true, false]);
  // The counter ends at midnight UTC, and names nobody.
  const { expiresAt, identifier } = (await first<{ expiresAt: string; identifier: string }>("SELECT expiresAt, identifier FROM verification WHERE identifier LIKE 'apps:%'"))!;
  expect(new Date(expiresAt).getTime() % 86_400_000).toBe(0);
  expect(identifier).not.toMatch(/gil|@/);
});

it("gives every studio the same room, and the desk's exception over it", async () => {
  expect(limitsOf({ limits_json: null })).toEqual({ apps: 100 });
  expect(limitsOf({ limits_json: '{"apps":4}' })).toEqual({ apps: 4 });
  for (const broken of ["{", "null", "[]", '{"apps":-1}', '{"apps":"9"}']) expect(limitsOf({ limits_json: broken }), broken).toEqual({ apps: 100 });

  await madeStudio("plans");
  const actor = { user: "owner of plans", workspace: "plans", role: "owner" } as const;
  await run("UPDATE workspace SET limits_json = '{\"apps\":1}' WHERE id = 'plans'");
  expect(await createApp(env.DB, actor, "One")).toMatchObject({ name: "One" });
  expect(await createApp(env.DB, actor, "Two")).toBe(null);
  await run("UPDATE workspace SET limits_json = NULL, state = 'closing' WHERE id = 'plans'");
  expect(await createApp(env.DB, actor, "Two")).toBe(null);
  await run("UPDATE workspace SET state = 'active' WHERE id = 'plans'");
  await run("DELETE FROM member WHERE workspace = 'plans'"); // Nobody owns it.
  expect(await createApp(env.DB, actor, "Two")).toBe(null);
  expect(await first("SELECT count(*) AS n FROM app WHERE workspace = 'plans'")).toEqual({ n: 1 });
});

it("forgets an old offer of a handover, and the studio of an agent whose approval is gone", async () => {
  await madeStudio("tidy");
  await run("INSERT INTO handover VALUES ('tidy', 'owner of tidy', 'owner of tidy', 1, 2)");
  await run("INSERT INTO agent_studio VALUES ('owner of tidy', 'no-such-agent', 'tidy', 1, NULL)");
  await cleanD1(env.DB, Date.now());
  expect(await first("SELECT (SELECT count(*) FROM handover) AS offers, (SELECT count(*) FROM agent_studio WHERE client = 'no-such-agent') AS picks")).toEqual({ offers: 0, picks: 0 });
});
