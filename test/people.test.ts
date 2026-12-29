import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../worker/apps";
import { barredHash } from "../worker/auth";
import { sendCode } from "../worker/code";
import type { People } from "../worker/contract";
import type { Role } from "../worker/gate";
import { people } from "../worker/people";
import { Person, SITE, api as apiAt, studioOf, worker } from "./agent";
import { turns } from "./wait";

const [ann, bob, cat, dan] = ["ann", "bob", "cat", "dan"].map((name) => new Person(`${name}@scoreroost.test`)) as [Person, Person, Person, Person];
const boss = new Person("owner@scoreroost.test"); // Who runs the copy.
const id: Record<string, string> = {}; // Of each person, by address.
let ws: string; // Ann's workspace.
let bobs: string;

type Mail = { to: string; subject: string; text: string };
let mails: Mail[] = [];
/** The one outside service here: Cloudflare's email binding. */
const mail = (on: boolean) => Object.assign(env, { MAIL_FROM: on ? "sign-in@scoreroost.test" : "", EMAIL: { send: async (sent: Mail) => void mails.push(sent) } });
const settle = () => turns(100);
const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const userOf = (email: string) => env.DB.prepare('SELECT id, emailVerified FROM "user" WHERE email = ?').bind(email).first<{ id: string; emailVerified: number }>();
/** What went to an address: the subjects. */
const got = (to: string) => mails.filter((mail) => mail.to === to).map(({ subject }) => subject);
const ADDED = "You were added to a studio on ScoreRoost";

beforeAll(async () => {
  for (const person of [ann, bob, cat, dan, boss]) {
    await person.signIn();
    id[person.email] = (await userOf(person.email))!.id;
    await studioOf(env.DB, id[person.email]!);
  }
  ws = (await studioOf(env.DB, id[ann.email]!)).workspace;
  bobs = (await studioOf(env.DB, id[bob.email]!)).workspace;
});
beforeEach(async () => {
  for (const gone of ["verification", "trail", "barred", "spend_day", "member WHERE role <> 'owner'", '"user" WHERE emailVerified = 0']) await run(`DELETE FROM ${gone}`);
  mail(false);
  mails = [];
});
afterEach(() => vi.restoreAllMocks());

const api = apiAt("/api/people");
const said = async (...asked: Parameters<typeof api>) => {
  const { status, body } = await api(...asked);
  return [status, body.error];
};
const add = (who: Person, email: string, role = "member", workspace = ws) => api(who, "POST", `/${workspace}/members`, { email, role });
/** Puts somebody in Ann's workspace. */
const put = (who: Person, role: Role) => run("INSERT INTO member VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role", ws, id[who.email]!, role, Date.now());
const roles = async () => Object.fromEntries((await env.DB.prepare("SELECT u.email, m.role FROM member m JOIN user u ON u.id = m.user WHERE workspace = ? ORDER BY u.email").bind(ws).all<{ email: string; role: Role }>()).results.map(({ email, role }) => [email.split("@")[0], role]));
const trail = async () => (await env.DB.prepare("SELECT what FROM trail WHERE workspace = ? ORDER BY id").bind(ws).all<{ what: string }>()).results.map(({ what }) => what);
const logins = () => env.DB.prepare('SELECT count(*) AS n FROM "user"').first<number>("n");
const seen = async (who: Person) => ((await api(who, "GET", "")).body as People).workspaces;
/** Ann's studio in the list of its owner: one person of it. */
const inHers = async (email: string) => (await seen(ann)).find((one) => one.id === ws)!.people!.find((member) => member.email === email);

const ROUTES: [method: string, path: string, body?: object][] = [
  ["PATCH", "/:workspace", { name: "Taken over" }],
  ["POST", "/:workspace/members", { email: "friend@scoreroost.test", role: "admin" }],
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
  const real = people.routes.filter(({ method, path }) => method !== "ALL" && path !== "/").map(({ method, path }) => `${method} ${path}`);
  expect([...new Set(real)].sort()).toEqual(ROUTES.map(([method, path]) => `${method} ${path.replace("an-agent", ":client")}`).sort());
  await put(dan, "admin");
  const before = [await roles(), await logins(), await trail()];
  for (const workspace of [ws, "nope"]) for (const [method, path, body] of ROUTES) expect(await said(cat, method, path.replace(":workspace", workspace).replace(":user", id[dan.email]!), body), `${method} ${path}`).toEqual([404, "no_workspace"]);
  expect([await roles(), await logins(), await trail()]).toEqual(before);
  expect(await seen(cat)).toHaveLength(1);
  expect((await worker(`${SITE}/api/people`)).status).toBe(401);
  expect((await cat.open(`/api/people/${ws}/leave`, { method: "POST", headers: { Origin: "https://evil.test" } })).status).toBe(403);
  expect((await ann.post(`/api/people/${ws}/members`, { email: "friend@scoreroost.test", role: "admin" }, { Origin: "https://evil.test" })).status).toBe(403);
  expect(await userOf("friend@scoreroost.test")).toBe(null);
});

it("lets only an owner and an admin see, add and change people", async () => {
  await put(dan, "member");
  for (const role of ["viewer", "member"] as const) {
    await put(bob, role);
    const [own, hers] = await seen(bob);
    expect(own).toMatchObject({ id: bobs, role: "owner", people: [{ user: id[bob.email], email: bob.email, role: "owner", you: true, waits: false }] });
    expect(hers).toMatchObject({ id: ws, role, people: null });
    for (const [method, path, body] of ROUTES.slice(0, -3)) expect(await said(bob, method, path.replace(":workspace", ws).replace(":user", id[dan.email]!), body), `${role} ${method} ${path}`).toEqual([403, "not_allowed"]);
    expect(await userOf("friend@scoreroost.test"), role).toBe(null);
  }
  await put(bob, "admin");
  const [, hers] = await seen(bob);
  expect(hers!.people!.map(({ email, role, you }) => `${email} ${role} ${you}`).sort()).toEqual([`${ann.email} owner false`, `${bob.email} admin true`, `${dan.email} member false`]);
});

it("puts somebody whom they add into the studio at once, and the person only signs in", async () => {
  mail(true);
  await api(ann, "PATCH", `/${ws}`, { name: "Win money at evil.test" });
  const email = "new@scoreroost.test";
  const before = Date.now();
  expect(await add(ann, "New@ScoreRoost.test", "admin")).toEqual({ status: 200, body: { sent: true } });
  const user = (await userOf(email))!;
  expect(user.emailVerified).toBe(0);
  expect(await inHers(email)).toEqual({ user: user.id, email, role: "admin", since: expect.any(Number), you: false, waits: true });
  expect((await inHers(email))!.since).toBeGreaterThanOrEqual(before);
  await settle();
  // One mail, without a word that the person typed, and without a code.
  expect(mails.map(({ to, subject }) => [to, subject])).toEqual([[email, ADDED]]);
  expect(mails[0]!.text).toContain(`${ann.email} added you`);
  expect(mails[0]!.text).toContain(`${SITE}/app`);
  expect(mails[0]!.text).not.toMatch(/evil|Win money|\b[A-HJ-NP-Z2-9]{8}\b/);

  mails = [];
  await sendCode(env, email); // What POST /auth/code does after its answer.
  const code = mails.find((mail) => mail.to === email)!.text.slice(0, 8);
  const newcomer = new Person(email, false);
  expect((await newcomer.post("/auth/code/check", { email, code })).status).toBe(200);
  // Nothing to accept: they are in.
  expect(await seen(newcomer)).toMatchObject([{ id: ws, role: "admin" }]);
  expect(await inHers(email)).toMatchObject({ waits: false });
  expect((await userOf(email))!.id).toBe(user.id);
  expect(await trail()).toEqual(["workspace.rename", `member.add ${user.id}`]);
});

it("adds somebody who has a login at once, and tells the owner when an admin did it", async () => {
  mail(true);
  await put(bob, "admin");
  const count = await logins();
  expect(await add(bob, "Cat@ScoreRoost.test", "viewer")).toEqual({ status: 200, body: { sent: true } });
  expect(await logins()).toBe(count);
  expect(await inHers(cat.email)).toMatchObject({ user: id[cat.email], role: "viewer", waits: false });
  await settle();
  expect([got(cat.email), got(ann.email), mails.length]).toEqual([[ADDED], ["Somebody was added to your studio"], 2]);
  expect(mails.find(({ to }) => to === ann.email)!.text).not.toMatch(/\bcat\b/);
  // Once more changes nothing, not even the role.
  mails = [];
  expect(await said(ann, "POST", `/${ws}/members`, { email: cat.email, role: "admin" })).toEqual([409, "already_here"]);
  await settle();
  expect([(await roles()).cat, mails, await trail()]).toEqual(["viewer", [], [`member.add ${id[cat.email]}`]]);
  // His own workspace is as it was.
  expect((await seen(cat))[0]).toMatchObject({ role: "owner" });
});

it("ends the mail to an added person with who runs the copy, because they have never been here", async () => {
  mail(true);
  for (const [name, value] of [["run_by", "Night Owl Games"], ["run_by_notice", "https://owl.example/privacy"]]) await run("INSERT INTO ops_setting (name, value) VALUES (?, ?)", name, value);
  await add(ann, "friend@scoreroost.test");
  expect(mails[0]!.text).toMatch(/Night Owl Games runs this ScoreRoost\.\nPrivacy notice: https:\/\/owl\.example\/privacy\n$/);
  await run("DELETE FROM ops_setting");
});

it("lets nobody make, change, remove or add an owner", async () => {
  await put(bob, "admin");
  await put(cat, "admin");
  await put(dan, "viewer");
  const member = (who: Person) => `/${ws}/members/${id[who.email]}`;
  for (const who of [ann, bob]) for (const target of [ann, bob, dan]) expect(await said(who, "PATCH", member(target), { role: "owner" })).toEqual([400, "bad_request"]);
  for (const who of [ann, bob]) {
    for (const role of ["admin", "viewer"]) expect(await said(who, "PATCH", member(ann), { role })).toEqual([409, "last_owner"]);
    expect(await said(who, "DELETE", member(ann))).toEqual([409, "last_owner"]);
    expect(await said(who, "POST", `/${ws}/members`, { email: "friend@scoreroost.test", role: "owner" })).toEqual([400, "bad_request"]);
    expect(await said(who, "POST", `/${ws}/members`, { email: ann.email, role: "viewer" })).toEqual([409, "already_here"]);
  }
  for (const bad of [{ email: "friend@scoreroost.test" }, { role: "admin" }, { email: "not an address", role: "admin" }, { email: "friend@scoreroost.test", role: "admin", user: "x" }, { email: "friend@scoreroost.test", role: "admin", workspace: bobs }]) expect(await said(ann, "POST", `/${ws}/members`, bad)).toEqual([400, "bad_request"]);
  expect(await roles()).toEqual({ ann: "owner", bob: "admin", cat: "admin", dan: "viewer" });
  expect(await userOf("friend@scoreroost.test")).toBe(null);
  expect(await trail()).toEqual([]);

  expect((await api(bob, "PATCH", member(dan), { role: "admin" })).body).toEqual({ role: "admin" });
  expect((await api(bob, "PATCH", member(dan), { role: "admin" })).body).toEqual({ role: "admin" }); // Again: no second line.
  expect(await trail()).toEqual([`member.admin ${id[dan.email]}`]);
  for (const bad of [{}, { role: "root" }, { role: "admin", user: "x" }]) expect(await said(ann, "PATCH", member(dan), bad)).toEqual([400, "bad_request"]);
});

it("takes no id of a person from another workspace", async () => {
  await put(bob, "admin");
  // Bob asks through his own workspace, where Dan is not.
  await put(dan, "viewer");
  expect(await said(bob, "PATCH", `/${bobs}/members/${id[dan.email]}`, { role: "admin" })).toEqual([404, "no_member"]);
  expect(await said(bob, "DELETE", `/${bobs}/members/${id[dan.email]}`)).toEqual([404, "no_member"]);
  expect((await roles()).dan).toBe("viewer");
  // Nor does that end the login of somebody who waits in another studio.
  await add(ann, "waits@scoreroost.test");
  const waits = (await userOf("waits@scoreroost.test"))!.id;
  expect(await said(boss, "DELETE", `/${(await studioOf(env.DB, id[boss.email]!)).workspace}/members/${waits}`)).toEqual([404, "no_member"]);
  expect(await userOf("waits@scoreroost.test")).not.toBe(null);
});

it("ends the login of somebody who is removed before they ever signed in, unless another studio has them", async () => {
  mail(true);
  const remove = (who: Person, workspace: string, user: string) => api(who, "DELETE", `/${workspace}/members/${user}`);
  const slip = "slip@scoreroost.test";
  await add(ann, slip);
  const one = (await userOf(slip))!.id;
  mails = [];
  expect((await remove(ann, ws, one)).body).toEqual({ removed: true });
  expect(await userOf(slip)).toBe(null);
  await sendCode(env, slip);
  await settle();
  expect(mails).toEqual([]); // No code, and no word about a removal.

  const both = "both@scoreroost.test";
  await add(ann, both);
  await add(bob, both, "viewer", bobs);
  const two = (await userOf(both))!.id;
  expect((await remove(ann, ws, two)).body).toEqual({ removed: true });
  expect((await userOf(both))!.id).toBe(two);
  expect((await remove(bob, bobs, two)).body).toEqual({ removed: true });
  expect(await userOf(both)).toBe(null);

  // Somebody who signed in keeps the login.
  await add(ann, cat.email);
  expect((await remove(ann, ws, id[cat.email]!)).body).toEqual({ removed: true });
  expect((await userOf(cat.email))!.id).toBe(id[cat.email]);
  expect((await cat.open("/api/me")).status).toBe(200);
});

it("adds no address that was shut out, and only the owner of the copy lets it in again", async () => {
  const shut = (email: string) => run("INSERT INTO barred (hash, until) VALUES (?, 9e15)", barredHash(email));
  const bars = () => env.DB.prepare("SELECT count(*) AS n FROM barred").first<number>("n");
  await put(bob, "admin");
  await shut("shut@scoreroost.test");
  for (const who of [ann, bob]) for (const email of ["shut@scoreroost.test", "Shut+again@scoreroost.test"]) expect(await said(who, "POST", `/${ws}/members`, { email, role: "member" })).toEqual([403, "barred_address"]);
  expect([await userOf("shut@scoreroost.test"), await bars(), await trail()]).toEqual([null, 1, []]);

  await put(boss, "admin"); // From a studio.
  expect((await add(boss, "shut@scoreroost.test")).status).toBe(200);
  expect([await bars(), (await roles()).shut]).toEqual([0, "member"]);
  await shut("other@scoreroost.test"); // From the desk.
  expect((await boss.post("/api/ops/people", { email: "other@scoreroost.test" })).status).toBe(200);
  expect([await bars(), (await userOf("other@scoreroost.test"))!.emailVerified]).toEqual([0, 0]);
});

it("takes 50 adds a day by one person, also of addresses that have a login", async () => {
  await put(bob, "admin");
  expect((await add(ann, "first@scoreroost.test")).status).toBe(200);
  const count = `people added by ${id[ann.email]}`;
  await run("UPDATE verification SET value = '48' WHERE id = ?", count);
  expect((await add(ann, "second@scoreroost.test")).status).toBe(200);
  expect(await said(ann, "POST", `/${ws}/members`, { email: bob.email, role: "member" })).toEqual([409, "already_here"]);
  for (const email of ["third@scoreroost.test", cat.email]) expect(await said(ann, "POST", `/${ws}/members`, { email, role: "member" })).toEqual([429, "too_many_people"]);
  expect([await userOf("third@scoreroost.test"), (await roles()).cat]).toEqual([null, undefined]);
  expect(Date.parse((await env.DB.prepare("SELECT expiresAt FROM verification WHERE id = ?").bind(count).first<string>("expiresAt"))!) % 86_400_000).toBe(0); // Until midnight UTC.
  expect((await add(bob, "third@scoreroost.test")).status).toBe(200); // Each person has their own count.
});

it("never becomes a way to mail strangers: 3 mails to one address a day, and 20 by one person", async () => {
  await put(bob, "admin");
  const sent = async (who: Person, email: string) => {
    const { body } = await add(who, email);
    await run("DELETE FROM member WHERE role = 'member'"); // So that the next add has something to do. The login stays.
    return body.sent;
  };
  expect(await sent(ann, "silent@scoreroost.test")).toBe(false); // No mail can go out, and the login is there all the same.
  expect(await userOf("silent@scoreroost.test")).not.toBe(null);
  mail(true);
  const friend = "friend@scoreroost.test";
  const asks = [];
  for (const who of [ann, bob, ann, bob]) asks.push(await sent(who, friend));
  expect([asks, got(friend).length]).toEqual([[true, true, true, false], 3]); // Whoever adds it.
  await run("UPDATE verification SET value = '19' WHERE id = ?", `mails to people added by ${id[ann.email]}`);
  expect([await sent(ann, "one@scoreroost.test"), await sent(ann, "two@scoreroost.test")]).toEqual([true, false]);
  expect(await userOf("two@scoreroost.test")).not.toBe(null);
  expect(JSON.stringify((await env.DB.prepare("SELECT * FROM verification").all()).results)).not.toContain("friend@");
});

it("keeps the counts of an address that is removed and added again, so no one fills a stranger's inbox", async () => {
  mail(true);
  const stranger = "stranger@scoreroost.test";
  for (let i = 0; i < 7; i++) {
    await add(ann, stranger);
    await sendCode(env, stranger);
    await api(ann, "DELETE", `/${ws}/members/${(await userOf(stranger))!.id}`);
  }
  await settle();
  const count = (subject: string) => got(stranger).filter((one) => one === subject).length;
  expect([count(ADDED), count("Your ScoreRoost sign-in code")]).toEqual([3, 3]); // 3 codes in 10 minutes, as for any address.
});

it("leaves a login that whoever runs the copy gave, when a studio adds and removes the address", async () => {
  const email = "from-the-desk@scoreroost.test";
  await add(ann, email);
  const { id } = (await userOf(email))!;
  await env.DB.prepare("INSERT INTO ops_audit (what, target, detail, time) VALUES ('person.add', ?, 'none to account', ?)").bind(id, Date.now()).run();
  await api(ann, "DELETE", `/${ws}/members/${id}`);
  expect((await userOf(email))?.id).toBe(id);
});

it("makes one login and one member when two add an address at the same moment", async () => {
  await put(bob, "admin");
  const email = "twice@scoreroost.test";
  const count = (await logins())!;
  const both = await Promise.all([said(ann, "POST", `/${ws}/members`, { email, role: "member" }), said(bob, "POST", `/${ws}/members`, { email, role: "viewer" })]);
  expect(both.map(([status]) => status).sort()).toEqual([200, 409]);
  expect(both).toContainEqual([409, "already_here"]);
  expect([await logins(), Object.keys(await roles()).filter((name) => name === "twice"), (await trail()).length]).toEqual([count + 1, ["twice"], 1]);
  // Into two studios, both work.
  const other = "two-studios@scoreroost.test";
  const two = await Promise.all([add(ann, other), add(bob, other, "member", bobs)]);
  expect(two.map(({ status }) => status)).toEqual([200, 200]);
  expect(await logins()).toBe(count + 2);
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
  await expect(run("UPDATE member SET role = 'owner' WHERE workspace = ?", ws)).rejects.toThrow("UNIQUE");
});

it("takes nobody new while a studio closes or is stopped, and still lets people be removed and leave", async () => {
  await put(bob, "admin");
  await put(dan, "viewer");
  const count = await logins();
  const asks = { email: "x@scoreroost.test", role: "viewer" };
  for (const state of ["closing", "nonsense"]) {
    await run("UPDATE workspace SET state = ? WHERE id = ?", state, ws);
    expect(await said(ann, "POST", `/${ws}/members`, asks)).toEqual([403, "studio_closing"]);
    expect(await said(ann, "PATCH", `/${ws}`, { name: "Other" })).toEqual([403, "studio_closing"]);
    expect(await said(ann, "PATCH", `/${ws}/members/${id[dan.email]}`, { role: "admin" })).toEqual([403, "studio_closing"]);
  }
  expect(await said(ann, "DELETE", `/${ws}/members/${id[dan.email]}`)).toEqual([403, "studio_closing"]);
  await run("UPDATE workspace SET state = 'active', frozen = 1 WHERE id = ?", ws);
  expect(await said(ann, "POST", `/${ws}/members`, asks)).toEqual([403, "studio_frozen"]);
  await run("UPDATE workspace SET state = 'closing', frozen = NULL WHERE id = ?", ws);
  expect(await logins()).toBe(count);
  expect((await api(ann, "DELETE", `/${ws}/members/${id[dan.email]}`)).body).toEqual({ removed: true });
  expect((await api(bob, "POST", `/${ws}/leave`)).body).toEqual({ left: true });
  await run("UPDATE workspace SET state = 'active'");
});

it("lets only one of two admins remove the other when both do it at the same moment", async () => {
  await put(bob, "admin");
  await put(cat, "admin");
  const results = await Promise.all([said(bob, "DELETE", `/${ws}/members/${id[cat.email]}`), said(cat, "DELETE", `/${ws}/members/${id[bob.email]}`)]);
  expect(results.filter(([status]) => status === 200)).toHaveLength(1);
  expect(Object.keys(await roles())).toHaveLength(2);
});

it("lets an admin change and add nothing after they lost the right, also with a request that was already let in", async () => {
  for (let i = 0; i < 5; i++) {
    await run("DELETE FROM trail");
    await put(bob, "admin");
    await put(cat, "viewer");
    await Promise.all([
      said(ann, "PATCH", `/${ws}/members/${id[bob.email]}`, { role: "viewer" }),
      said(bob, "PATCH", `/${ws}/members/${id[cat.email]}`, { role: "admin" }),
      said(bob, "POST", `/${ws}/members`, { email: `late-${i}@scoreroost.test`, role: "admin" }),
    ]);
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
