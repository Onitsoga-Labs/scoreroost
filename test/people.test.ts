import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../worker/apps";
import type { Apps, People } from "../worker/contract";
import type { Role } from "../worker/gate";
import { cleanD1 } from "../worker/jobs";
import { people } from "../worker/people";
import { Person, SITE, api as apiAt, studioOf, worker } from "./agent";

const [ann, bob, cat, dan] = ["ann", "bob", "cat", "dan"].map((name) => new Person(`${name}@scoreroost.test`)) as [Person, Person, Person, Person];
const id: Record<string, string> = {}; // Of each person, by address.
let ws: string; // Ann's workspace.
let bobs: string;

type Mail = { to: string; subject: string; text: string };
let mails: Mail[] = [];
/** The one outside service here: Cloudflare's email binding. */
const mail = (on: boolean) => Object.assign(env, { MAIL_FROM: on ? "sign-in@scoreroost.test" : "", EMAIL: { send: async (sent: Mail) => void mails.push(sent) } });
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

beforeAll(async () => {
  for (const person of [ann, bob, cat, dan]) {
    await person.signIn();
    id[person.email] = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(person.email).first<string>("id"))!;
    await studioOf(env.DB, id[person.email]!);
  }
  ws = (await studioOf(env.DB, id[ann.email]!)).workspace;
  bobs = (await studioOf(env.DB, id[bob.email]!)).workspace;
});
beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM invite"), env.DB.prepare("DELETE FROM verification"), env.DB.prepare("DELETE FROM trail"), env.DB.prepare("DELETE FROM member WHERE role <> 'owner'")]);
  mail(false);
  mails = [];
});
afterEach(() => vi.restoreAllMocks());

const api = apiAt("/api/people");
const said = async (...asked: Parameters<typeof api>) => {
  const { status, body } = await api(...asked);
  return [status, body.error];
};
/** Puts somebody in Ann's workspace. */
const put = (who: Person, role: Role) => env.DB.prepare("INSERT INTO member VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role").bind(ws, id[who.email]!, role, Date.now()).run();
const roles = async () => Object.fromEntries((await env.DB.prepare("SELECT u.email, m.role FROM member m JOIN user u ON u.id = m.user WHERE workspace = ? ORDER BY u.email").bind(ws).all<{ email: string; role: Role }>()).results.map(({ email, role }) => [email.split("@")[0], role]));
const trail = async () => (await env.DB.prepare("SELECT what FROM trail WHERE workspace = ? ORDER BY id").bind(ws).all<{ what: string }>()).results.map(({ what }) => what);
const open = () => env.DB.prepare("SELECT count(*) AS n FROM invite").first<number>("n");
const invite = async (from: Person, to: string, role = "member") => {
  const { body } = await api(from, "POST", `/${ws}/invites`, { email: to, role });
  return (body.link as string).split("#")[1]!;
};
const seen = async (who: Person) => ((await api(who, "GET", "")).body as People).workspaces;

const ROUTES: [method: string, path: string, body?: object][] = [
  ["PATCH", "/:workspace", { name: "Taken over" }],
  ["POST", "/:workspace/invites", { email: "friend@scoreroost.test", role: "admin" }],
  ["POST", "/:workspace/invites/revoke", { id: "a".repeat(64) }],
  ["PATCH", "/:workspace/members/:user", { role: "viewer" }],
  ["GET", "/:workspace/members/:user/keys"],
  ["DELETE", "/:workspace/members/:user"],
  ["DELETE", "/:workspace/agents/:user/an-agent"],
  ["GET", "/:workspace/changes"],
  ["POST", "/:workspace/leave"],
  ["GET", "/:workspace/agents"],
  ["POST", "/:workspace/agents", {}],
];

it("answers 404 on every route for a workspace that the person is not in, as for one that is not there", async () => {
  const real = people.routes.filter(({ method, path }) => method !== "ALL" && path !== "/" && !path.startsWith("/invite")).map(({ method, path }) => `${method} ${path}`);
  expect([...new Set(real)].sort()).toEqual(ROUTES.map(([method, path]) => `${method} ${path.replace("an-agent", ":client")}`).sort());
  await put(dan, "admin");
  await invite(ann, "friend@scoreroost.test");
  const before = [await roles(), await open(), await trail()];
  for (const workspace of [ws, "nope"]) for (const [method, path, body] of ROUTES) expect(await said(cat, method, path.replace(":workspace", workspace).replace(":user", id[dan.email]!), body), `${method} ${path}`).toEqual([404, "no_workspace"]);
  expect([await roles(), await open(), await trail()]).toEqual(before);
  expect(await seen(cat)).toHaveLength(1);
  expect((await worker(`${SITE}/api/people`)).status).toBe(401);
  expect((await cat.open(`/api/people/${ws}/leave`, { method: "POST", headers: { Origin: "https://evil.test" } })).status).toBe(403);
});

it("lets only an owner and an admin see and change people", async () => {
  await put(dan, "member");
  const friend = await invite(ann, "friend@scoreroost.test");
  for (const role of ["viewer", "member"] as const) {
    await put(bob, role);
    const [own, hers] = await seen(bob);
    expect(own).toMatchObject({ id: bobs, role: "owner", people: [{ user: id[bob.email], email: bob.email, role: "owner", you: true }], invites: [] });
    expect(hers).toMatchObject({ id: ws, role, people: null, invites: null });
    for (const [method, path, body] of ROUTES.slice(0, -3)) expect(await said(bob, method, path.replace(":workspace", ws).replace(":user", id[dan.email]!), body), `${role} ${method} ${path}`).toEqual([403, "not_allowed"]);
  }
  await put(bob, "admin");
  const [, hers] = await seen(bob);
  expect(hers!.people!.map(({ email, role, you }) => `${email} ${role} ${you}`).sort()).toEqual([`${ann.email} owner false`, `${bob.email} admin true`, `${dan.email} member false`]);
  expect(hers!.invites).toEqual([{ id: expect.stringMatching(/^[0-9a-f]{64}$/), email: "friend@scoreroost.test", role: "member", created: expect.any(Number), expires: expect.any(Number) }]);
  expect(JSON.stringify(hers)).not.toContain(friend);
});

it("ends the mail of an invite with who runs the copy, because the invited person has never been here", async () => {
  mail(true);
  await env.DB.batch([["run_by", "Night Owl Games"], ["run_by_notice", "https://owl.example/privacy"]].map(([name, value]) => env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES (?, ?)").bind(name!, value!)));
  await invite(ann, "friend@scoreroost.test");
  expect(mails[0]!.text).toMatch(/Night Owl Games runs this ScoreRoost\.\nPrivacy notice: https:\/\/owl\.example\/privacy\n$/);
  await env.DB.exec("DELETE FROM ops_setting");
});

it("lets nobody make, change, remove or invite an owner", async () => {
  await put(bob, "admin");
  await put(cat, "admin");
  await put(dan, "viewer");
  const member = (who: Person) => `/${ws}/members/${id[who.email]}`;
  for (const who of [ann, bob]) for (const target of [ann, bob, dan]) expect(await said(who, "PATCH", member(target), { role: "owner" })).toEqual([400, "bad_request"]);
  for (const who of [ann, bob]) {
    for (const role of ["admin", "viewer"]) expect(await said(who, "PATCH", member(ann), { role })).toEqual([409, "last_owner"]);
    expect(await said(who, "DELETE", member(ann))).toEqual([409, "last_owner"]);
  }
  expect(await said(bob, "POST", `/${ws}/invites`, { email: "friend@scoreroost.test", role: "owner" })).toEqual([400, "bad_request"]);
  expect(await roles()).toEqual({ ann: "owner", bob: "admin", cat: "admin", dan: "viewer" });
  expect(await trail()).toEqual([]);

  expect((await api(bob, "PATCH", member(dan), { role: "admin" })).body).toEqual({ role: "admin" });
  expect((await api(bob, "PATCH", member(dan), { role: "admin" })).body).toEqual({ role: "admin" }); // Again: no second line.
  expect(await trail()).toEqual([`member.admin ${id[dan.email]}`]);
  for (const bad of [{}, { role: "root" }, { role: "admin", user: "x" }]) expect(await said(ann, "PATCH", member(dan), bad)).toEqual([400, "bad_request"]);
});

it("takes no id of a person or an invite from another workspace", async () => {
  await put(bob, "admin");
  const code = await invite(ann, "friend@scoreroost.test");
  const hash = (await seen(ann))[0]!.invites![0]!.id;
  // Bob asks through his own workspace, where Dan is not.
  await put(dan, "viewer");
  expect(await said(bob, "PATCH", `/${bobs}/members/${id[dan.email]}`, { role: "admin" })).toEqual([404, "no_member"]);
  expect(await said(bob, "DELETE", `/${bobs}/members/${id[dan.email]}`)).toEqual([404, "no_member"]);
  expect(await said(bob, "POST", `/${bobs}/invites/revoke`, { id: hash })).toEqual([404, "no_invite"]);
  expect([await open(), (await roles()).dan]).toEqual([1, "viewer"]);
  expect(code).toHaveLength(43);
});

it("lets the invited person in once, and tells nobody else what it is for", async () => {
  await api(ann, "PATCH", `/${ws}`, { name: "Puzzle people" });
  const before = Date.now();
  const { body } = await api(ann, "POST", `/${ws}/invites`, { email: "Bob@ScoreRoost.test", role: "admin" });
  expect(body).toEqual({ link: expect.stringMatching(new RegExp(`^${SITE}/invite#[\\w-]{43}$`)), sent: false });
  const code = body.link.split("#")[1];
  // Only a hash is in the database.
  expect(JSON.stringify((await env.DB.prepare("SELECT * FROM invite").all()).results)).not.toContain(code);

  for (const path of ["/invite", "/invite/accept"]) {
    const other = await api(cat, "POST", path, { code });
    expect([other.status, other.body.error]).toEqual([403, "other_address"]);
    expect(JSON.stringify(other.body)).not.toMatch(/ann@|bob@|Puzzle/i);
    expect(await said(bob, "POST", path, { code: "x".repeat(43) })).toEqual([404, "no_invite"]);
    expect(await said(bob, "POST", path, {})).toEqual([400, "bad_request"]);
    expect((await worker(`${SITE}/api/people${path}`, { method: "POST", headers: { Origin: SITE }, body: JSON.stringify({ code }) })).status).toBe(401);
  }
  const info = (await api(bob, "POST", "/invite", { code })).body;
  expect(info).toEqual({ workspace: "Puzzle people", role: "admin", by: ann.email, expires: expect.any(Number) });
  expect(info.expires - before).toBeGreaterThanOrEqual(7 * 86_400_000);
  expect(info.expires - before).toBeLessThan(7 * 86_400_000 + 60_000);

  mail(true);
  const twice = await Promise.all([api(bob, "POST", "/invite/accept", { code }), api(bob, "POST", "/invite/accept", { code })]);
  expect(twice.map(({ status }) => status).sort()).toEqual([200, 404]);
  expect(twice.find(({ status }) => status === 200)!.body).toEqual({ workspace: ws });
  expect(await said(bob, "POST", "/invite/accept", { code })).toEqual([404, "no_invite"]);
  expect([await roles(), await open()]).toEqual([{ ann: "owner", bob: "admin" }, 0]);
  expect(await trail()).toEqual(["workspace.rename", "invite.add admin", "member.join admin"]);
  await settle();
  expect(mails.map(({ to, subject }) => [to, subject])).toEqual([[ann.email, "Somebody joined your studio"]]);
  expect(mails[0]!.text).not.toContain("bob");
  // His own workspace is as it was.
  expect((await seen(bob))[0]).toMatchObject({ id: bobs, role: "owner" });
  expect(await said(ann, "POST", `/${ws}/invites`, { email: bob.email, role: "viewer" })).toEqual([409, "already_here"]);
});

it("shows the invites for an address to its person, who joins without the link", async () => {
  await api(ann, "PATCH", `/${ws}`, { name: "Puzzle people" });
  const waits = async (who: Person) => ((await (await who.open("/api/apps")).json()) as Apps).invites;
  await invite(ann, bob.email, "viewer");
  const [one, ...more] = await waits(bob);
  expect([one, more]).toEqual([{ id: expect.stringMatching(/^[0-9a-f]{64}$/), workspace: "Puzzle people", role: "viewer", by: ann.email, expires: expect.any(Number) }, []]);
  // Nobody else sees it. Who made it knows its id, and so does an admin of the studio: it opens nothing for them.
  for (const other of [ann, cat]) {
    expect(await waits(other)).toEqual([]);
    expect(await said(other, "POST", "/invite/accept", { id: one!.id })).toEqual([403, "other_address"]);
  }
  for (const body of [{ id: "a".repeat(63) }, { id: one!.id, code: "x" }, { id: [one!.id] }]) expect(await said(bob, "POST", "/invite/accept", body)).toEqual([400, "bad_request"]);
  expect(await said(bob, "POST", "/invite/accept", { id: "a".repeat(64) })).toEqual([404, "no_invite"]);
  expect(await said(bob, "POST", "/invite", { id: one!.id })).toEqual([400, "bad_request"]); // Only the link opens that page.

  // It waits only while it works.
  const set = (what: string, ...values: unknown[]) => env.DB.prepare(what).bind(...values).run();
  await set("UPDATE workspace SET state = 'closing' WHERE id = ?", ws);
  expect(await waits(bob)).toEqual([]);
  expect(await said(bob, "POST", "/invite/accept", { id: one!.id })).toEqual([404, "no_invite"]);
  await set("UPDATE workspace SET state = 'active' WHERE id = ?", ws);
  await set("UPDATE invite SET expires = ?", Date.now() - 1);
  expect(await waits(bob)).toEqual([]);
  expect(await said(bob, "POST", "/invite/accept", { id: one!.id })).toEqual([404, "no_invite"]);
  await set("UPDATE invite SET expires = ?", one!.expires);

  const twice = await Promise.all([api(bob, "POST", "/invite/accept", { id: one!.id }), api(bob, "POST", "/invite/accept", { id: one!.id })]);
  expect(twice.map(({ status }) => status).sort()).toEqual([200, 404]);
  expect([await roles(), await waits(bob), await open()]).toEqual([{ ann: "owner", bob: "viewer" }, [], 0]);
  // Somebody who is in the studio by now has nothing to answer.
  await invite(ann, cat.email);
  await put(cat, "member");
  expect(await waits(cat)).toEqual([]);
});

it("lets the invited person say no, and shows ten invites at most", async () => {
  const waits = async (who: Person) => ((await (await who.open("/api/apps")).json()) as Apps).invites;
  await invite(ann, bob.email);
  const [one] = await waits(bob);
  // Who made it and somebody else cannot answer for him.
  for (const other of [ann, cat]) expect(await said(other, "POST", "/invite/decline", { id: one!.id })).toEqual([404, "no_invite"]);
  expect(await said(bob, "POST", "/invite/decline", {})).toEqual([400, "bad_request"]);
  expect(await waits(bob)).toEqual([one]);
  expect(await api(bob, "POST", "/invite/decline", { id: one!.id })).toEqual({ status: 200, body: { declined: true } });
  expect([await waits(bob), await open(), await roles()]).toEqual([[], 0, { ann: "owner" }]);
  expect(await said(bob, "POST", "/invite/decline", { id: one!.id })).toEqual([404, "no_invite"]);

  const add = env.DB.prepare("INSERT INTO invite (hash, workspace, email, role, created_by, created, expires) VALUES (?, ?, ?, 'viewer', ?, ?, ?)");
  const now = Date.now();
  await env.DB.batch(Array.from({ length: 12 }, (_, i) => add.bind(`${i}`.padStart(64, "0"), ws, bob.email, id[ann.email]!, now + i, now + 60_000)));
  const ten = await waits(bob);
  expect(ten).toHaveLength(10);
  await api(bob, "POST", "/invite/decline", { id: ten[0]!.id });
  expect((await waits(bob)).at(-1)!.id).toBe("10".padStart(64, "0")); // The next one takes the free place.
});

it("ends an invite when it is taken back, too old, or made again", async () => {
  const first = await invite(ann, bob.email, "viewer");
  const second = await invite(ann, bob.email, "member");
  expect(await open()).toBe(1);
  expect(await said(bob, "POST", "/invite", { code: first })).toEqual([404, "no_invite"]);
  expect((await api(bob, "POST", "/invite", { code: second })).body.role).toBe("member");
  const hash = (await seen(ann))[0]!.invites![0]!.id;
  expect((await api(ann, "POST", `/${ws}/invites/revoke`, { id: hash })).body).toEqual({ revoked: true });
  expect(await said(ann, "POST", `/${ws}/invites/revoke`, { id: hash })).toEqual([404, "no_invite"]);
  expect(await said(bob, "POST", "/invite/accept", { code: second })).toEqual([404, "no_invite"]);

  const third = await invite(ann, bob.email);
  await env.DB.prepare("UPDATE invite SET expires = ?").bind(Date.now() - 1).run();
  expect(await said(bob, "POST", "/invite/accept", { code: third })).toEqual([404, "no_invite"]);
  expect((await seen(ann))[0]!.invites).toEqual([]);
  await cleanD1(env.DB, Date.now());
  expect(await open()).toBe(0);
  expect(await roles()).toEqual({ ann: "owner" });
});

it("ends the invites of somebody who leaves, is removed or may no longer invite, so that nobody lets themselves in again", async () => {
  const ways: (() => Promise<unknown>)[] = [
    () => api(bob, "POST", `/${ws}/leave`),
    () => api(ann, "DELETE", `/${ws}/members/${id[bob.email]}`),
    () => api(ann, "PATCH", `/${ws}/members/${id[bob.email]}`, { role: "member" }),
  ];
  for (const end of ways) {
    await put(bob, "admin");
    const his = await invite(bob, cat.email);
    const hers = await invite(ann, dan.email);
    await end();
    expect(await said(cat, "POST", "/invite/accept", { code: his })).toEqual([404, "no_invite"]);
    expect((await api(dan, "POST", "/invite", { code: hers })).status).toBe(200);
  }
});

it("has room for 10 open invites, also when two people ask at the same moment", async () => {
  await put(bob, "admin");
  for (let i = 0; i < 9; i++) await invite(ann, `friend-${i}@scoreroost.test`);
  const last = await Promise.all([said(ann, "POST", `/${ws}/invites`, { email: "x@scoreroost.test", role: "viewer" }), said(bob, "POST", `/${ws}/invites`, { email: "y@scoreroost.test", role: "viewer" })]);
  expect(last.map(([status]) => status).sort()).toEqual([200, 422]);
  expect(last).toContainEqual([422, "too_many_invites"]);
  expect(await open()).toBe(10);
  await invite(ann, "friend-3@scoreroost.test"); // Made again, it takes its own place.
  expect(await open()).toBe(10);
});

it("mails the link without a word that the inviter typed, and never becomes a way to mail strangers", async () => {
  mail(true);
  await api(ann, "PATCH", `/${ws}`, { name: "Win money at evil.test" });
  const ask = async (email: string) => (await api(ann, "POST", `/${ws}/invites`, { email, role: "viewer" })).body;
  const { link, sent } = await ask("friend@scoreroost.test");
  expect(sent).toBe(true);
  expect(mails).toMatchObject([{ to: "friend@scoreroost.test" }]);
  expect(mails[0]!.text).toContain(`${ann.email} invites you`);
  expect(mails[0]!.text).toContain(link);
  expect(JSON.stringify(mails)).not.toContain("evil");
  for (let i = 0; i < 3; i++) expect((await ask("friend@scoreroost.test")).link).toBeTruthy();
  expect(mails).toHaveLength(3); // To one address. The link is still shown.
  // Near the limit of one person.
  await env.DB.prepare("UPDATE verification SET value = '19' WHERE id = ?").bind(`invites by ${id[ann.email]}`).run();
  expect([(await ask("one@scoreroost.test")).sent, (await ask("two@scoreroost.test")).sent]).toEqual([true, false]);
  expect(JSON.stringify((await env.DB.prepare("SELECT * FROM verification").all()).results)).not.toContain("friend@");
});

it("lets everybody leave but the owner, and has no room for a second owner", async () => {
  for (const [who, role] of [[bob, "admin"], [cat, "member"], [dan, "viewer"]] as const) {
    await put(who, role);
    expect((await api(who, "POST", `/${ws}/leave`)).body).toEqual({ left: true });
    expect(await said(who, "POST", `/${ws}/leave`)).toEqual([404, "no_workspace"]);
  }
  expect(await said(ann, "POST", `/${ws}/leave`)).toEqual([409, "last_owner"]);
  expect(await roles()).toEqual({ ann: "owner" });
  await put(bob, "admin");
  await expect(env.DB.prepare("UPDATE member SET role = 'owner' WHERE workspace = ?").bind(ws).run()).rejects.toThrow("UNIQUE");
});

it("takes nobody new while a studio closes, and still lets people be removed and leave", async () => {
  await put(bob, "admin");
  await put(dan, "viewer");
  const code = await invite(ann, cat.email);
  for (const state of ["closing", "nonsense"]) {
    await env.DB.prepare("UPDATE workspace SET state = ? WHERE id = ?").bind(state, ws).run();
    expect(await said(cat, "POST", "/invite", { code })).toEqual([404, "no_invite"]);
    expect(await said(cat, "POST", "/invite/accept", { code })).toEqual([404, "no_invite"]);
    expect(await said(ann, "POST", `/${ws}/invites`, { email: "x@scoreroost.test", role: "viewer" })).toEqual([403, "studio_closing"]);
    expect(await said(ann, "PATCH", `/${ws}`, { name: "Other" })).toEqual([403, "studio_closing"]);
    expect(await said(ann, "PATCH", `/${ws}/members/${id[dan.email]}`, { role: "admin" })).toEqual([403, "studio_closing"]);
  }
  expect(await said(ann, "DELETE", `/${ws}/members/${id[dan.email]}`)).toEqual([403, "studio_closing"]);
  await env.DB.prepare("UPDATE workspace SET state = 'closing' WHERE id = ?").bind(ws).run();
  expect((await api(ann, "DELETE", `/${ws}/members/${id[dan.email]}`)).body).toEqual({ removed: true });
  expect((await api(bob, "POST", `/${ws}/leave`)).body).toEqual({ left: true });
  await env.DB.prepare("UPDATE workspace SET state = 'active'").run();
});

it("lets only one of two admins remove the other when both do it at the same moment", async () => {
  await put(bob, "admin");
  await put(cat, "admin");
  const results = await Promise.all([said(bob, "DELETE", `/${ws}/members/${id[cat.email]}`), said(cat, "DELETE", `/${ws}/members/${id[bob.email]}`)]);
  expect(results.filter(([status]) => status === 200)).toHaveLength(1);
  expect(Object.keys(await roles())).toHaveLength(2);
});

it("lets an admin change nothing after they lost the right, also with a request that was already let in", async () => {
  for (let i = 0; i < 5; i++) {
    await env.DB.prepare("DELETE FROM trail").run();
    await put(bob, "admin");
    await put(cat, "viewer");
    await Promise.all([said(ann, "PATCH", `/${ws}/members/${id[bob.email]}`, { role: "viewer" }), said(bob, "PATCH", `/${ws}/members/${id[cat.email]}`, { role: "admin" })]);
    // Whichever came first, nothing by Bob stands after the line that took his right.
    expect((await trail()).at(-1)).toBe(`member.viewer ${id[bob.email]}`);
  }
});

it("does not bring somebody back when their role changes while they leave", async () => {
  await put(bob, "viewer");
  const [changed, left] = await Promise.all([said(ann, "PATCH", `/${ws}/members/${id[bob.email]}`, { role: "admin" }), said(bob, "POST", `/${ws}/leave`)]);
  expect(left).toEqual([200, undefined]);
  expect([[200, undefined], [404, "no_member"]]).toContainEqual(changed);
  expect(await roles()).toEqual({ ann: "owner" });
});

it("removes a person at once, and tells them", async () => {
  mail(true);
  const app = (await createApp(env.DB, await studioOf(env.DB, id[ann.email]!), "Game"))!;
  await put(bob, "admin");
  const reach = async () => (await bob.open(`/api/apps/${app.id}`)).status;
  expect(await reach()).toBe(200);
  expect((await api(ann, "DELETE", `/${ws}/members/${id[bob.email]}`)).body).toEqual({ removed: true });
  expect(await reach()).toBe(404);
  expect(await said(ann, "DELETE", `/${ws}/members/${id[bob.email]}`)).toEqual([404, "no_member"]);
  await settle();
  expect(mails.map(({ to, subject }) => [to, subject])).toEqual([[bob.email, "You were removed from a studio"]]);
  expect(await trail()).toContain(`member.remove ${id[bob.email]}`);
});
