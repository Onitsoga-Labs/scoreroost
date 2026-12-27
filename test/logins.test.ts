import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { barredHash } from "../worker/auth";
import { takeMail } from "../worker/guard";
import { mayChangeEmail } from "../worker/new-email";
import { runJob } from "../worker/jobs";
import { QUIET_MONTHS } from "../worker/numbers";
import { MONTHS, endQuietLogins, quietNow } from "../worker/quiet-logins";
import { setLastDay } from "../worker/ending";
import { Agent, Person, api, madeStudio } from "./agent";
import { turns } from "./wait";

/* The life of a login: how it gets another address, the trace of each sign-in, and the end of one that nobody uses. */

const RESTORE = Object.values(import.meta.glob<string>("../docs/RESTORE.md", { query: "?raw", import: "default", eager: true }))[0]!;
type Mail = { to: string; subject: string; text: string };
let mails: Mail[] = [];
let down = false;
beforeEach(async () => {
  [mails, down] = [[], false];
  Object.assign(env, { MAIL_FROM: "sign-in@scoreroost.test", EMAIL: { send: async (sent: Mail) => (down ? Promise.reject(new Error("no")) : void mails.push(sent)) } });
  await run("DELETE FROM ops_setting");
});
const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const one = <T>(query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).first<T>();
const idOf = async (email: string) => (await one<{ id: string }>("SELECT id FROM user WHERE email = ?", email))?.id;
const signedIn = async (email: string, studio = false) => {
  const person = new Person(email, studio);
  await person.signIn();
  return { person, user: (await idOf(email))! };
};
const send = api();
/** Work that runs after the answer. */
const mailTo = (to: string) => vi.waitFor(() => (expect(mails.some((mail) => mail.to === to)).toBe(true), mails.find((mail) => mail.to === to)!));
const codeIn = ({ text }: Mail) => text.split("\n")[0]!;
const age = (user: string, minutes: number) => run("UPDATE session SET createdAt = ? WHERE userId = ?", new Date(Date.now() - minutes * 60_000).toISOString(), user);

describe("another email address", () => {
  it("takes a code to the new address, ends the other sessions, tells the old address, and keeps the studio", async () => {
    const { person, user } = await signedIn("move@scoreroost.test", true);
    const other = new Person("move@scoreroost.test");
    await other.signIn();
    expect(await send(person, "POST", "/api/account/email", { email: " Moved@Scoreroost.Test " })).toEqual({ status: 200, body: { sent: true, throwaway: false } });
    const code = codeIn(await mailTo("moved@scoreroost.test"));
    expect(mails[0]!.subject).not.toContain(code);
    // Neither the address nor the code stands in the row.
    expect(JSON.stringify((await env.DB.prepare("SELECT * FROM verification").all()).results)).not.toMatch(new RegExp(`moved@|${code}`));
    expect(await send(person, "POST", "/api/account/email/check", { email: "moved@scoreroost.test", code: "AAAAAAAA" })).toMatchObject({ status: 422, body: { error: "wrong_code" } });
    expect(await send(person, "POST", "/api/account/email/check", { email: "else@scoreroost.test", code })).toMatchObject({ status: 422, body: { error: "wrong_code" } });
    expect(await send(person, "POST", "/api/account/email/check", { email: "moved@scoreroost.test", code: code.toLowerCase() })).toEqual({ status: 200, body: { email: "moved@scoreroost.test" } });
    expect(await idOf("moved@scoreroost.test")).toBe(user);
    expect((await send(person, "GET", "/api/account")).body).toMatchObject({ email: "moved@scoreroost.test", studios: [{ role: "owner" }] });
    expect((await other.open("/api/me")).status).toBe(401);
    const told = mails.find(({ to }) => to === "move@scoreroost.test")!;
    expect(told.text).toContain("This address does not open it any more.");
    expect(told.text).not.toContain("moved@"); // Whoever reads the old inbox does not learn the new one.
    // Once only.
    expect((await send(person, "POST", "/api/account/email/check", { email: "moved@scoreroost.test", code })).status).toBe(422);
    expect((await one<{ n: number }>("SELECT count(*) AS n FROM trail WHERE who = ? AND what = 'session.new_email'", user))!.n).toBe(1);
  });

  it("gives no fresh day of new studios and apps", async () => {
    const { person, user } = await signedIn("fresh@scoreroost.test", true);
    const studio = (await one<{ workspace: string }>("SELECT workspace FROM member WHERE user = ? AND role = 'owner'", user))!.workspace;
    const use = async (path: string, more: object = {}) => {
      for (let i = 0; i < 50; i++) if ((await send(person, "POST", path, { name: `New ${mails.length} ${i}`, ...more })).status >= 400) return i;
      throw new Error("no end");
    };
    expect([(await use("/api/studios")) > 0, (await use("/api/apps", { workspace: studio })) > 0]).toEqual([true, true]);
    await send(person, "POST", "/api/account/email", { email: "fresh-too@scoreroost.test" });
    const code = codeIn(await mailTo("fresh-too@scoreroost.test"));
    expect((await send(person, "POST", "/api/account/email/check", { email: "fresh-too@scoreroost.test", code })).status).toBe(200);
    expect([await use("/api/studios"), await use("/api/apps", { workspace: studio })]).toEqual([0, 0]);
  });

  it("answers the same for an address that has an account, is barred, or is free, and tells only the inbox", async () => {
    const { person } = await signedIn("asker@scoreroost.test");
    const { user: hers } = await signedIn("taken@scoreroost.test");
    const said = [];
    for (const email of ["taken@scoreroost.test", "free@scoreroost.test"]) said.push(await send(person, "POST", "/api/account/email", { email }));
    expect(said[0]).toEqual(said[1]);
    const note = await mailTo("taken@scoreroost.test");
    expect(note.text).toContain("It already has an account of its own");
    expect(note.text).not.toContain("asker@");
    await mailTo("free@scoreroost.test");
    // Taken between the code and its use: the same answer as for a wrong code, and nobody loses anything.
    const code = codeIn(mails.find(({ to }) => to === "free@scoreroost.test")!);
    await signedIn("free@scoreroost.test");
    expect((await send(person, "POST", "/api/account/email/check", { email: "free@scoreroost.test", code })).body.error).toBe("wrong_code");
    expect([await idOf("taken@scoreroost.test"), !!(await idOf("asker@scoreroost.test"))]).toEqual([hers, true]);
  });

  it("ends a code after 10 minutes, and takes none for an address that was barred since", async () => {
    const { person, user } = await signedIn("slow@scoreroost.test");
    const email = "slow2@scoreroost.test";
    const fresh = async () => ((mails = []), await send(person, "POST", "/api/account/email", { email }), codeIn(await mailTo(email)));
    const check = async (code: string) => (await send(person, "POST", "/api/account/email/check", { email, code })).body;
    const late = await fresh();
    await run("UPDATE verification SET expiresAt = ? WHERE id = ?", new Date(Date.now() - 1000).toISOString(), `new email:${user}`);
    expect((await check(late)).error).toBe("wrong_code");
    const code = await fresh();
    await run("INSERT INTO barred (hash, until) VALUES (?, 9e15)", barredHash(email));
    expect((await check(code)).error).toBe("wrong_code");
    expect(await idOf("slow@scoreroost.test")).toBe(user);
    await run("DELETE FROM barred WHERE hash = ?", barredHash(email));
    expect(await check(await fresh())).toEqual({ email });
  });

  it("needs a fresh sign-in, a session and 5 asks a day at most", async () => {
    const { person, user } = await signedIn("often@scoreroost.test");
    await age(user, 11);
    expect((await send(person, "POST", "/api/account/email", { email: "a@scoreroost.test" })).body.error).toBe("sign_in_again");
    await age(user, 1);
    for (let i = 0; i < 5; i++) expect((await send(person, "POST", "/api/account/email", { email: `a${i}@scoreroost.test` })).status).toBe(200);
    expect(await send(person, "POST", "/api/account/email", { email: "a9@scoreroost.test" })).toMatchObject({ status: 429, body: { error: "too_many_email_changes" } });
    expect((await send(new Person("nobody@scoreroost.test"), "POST", "/api/account/email", { email: "a@scoreroost.test" })).status).toBe(401);
    // The code of one person is worth nothing to another.
    await mailTo("a4@scoreroost.test");
    const { person: other } = await signedIn("other@scoreroost.test");
    expect((await send(other, "POST", "/api/account/email/check", { email: "a4@scoreroost.test", code: codeIn(mails.find(({ to }) => to === "a4@scoreroost.test")!) })).body.error).toBe("wrong_code");
  });

  it("sends from the strangers' part of the mails, and without one the code from before still works", async () => {
    const { person } = await signedIn("full@scoreroost.test");
    await send(person, "POST", "/api/account/email", { email: "full2@scoreroost.test" });
    const code = codeIn(await mailTo("full2@scoreroost.test"));
    try {
      while (await takeMail(env.DB, "last"));
      await send(person, "POST", "/api/account/email", { email: "full2@scoreroost.test" });
      await turns(250);
      expect(mails.filter(({ to }) => to === "full2@scoreroost.test")).toHaveLength(1);
      expect(await takeMail(env.DB, "usual")).toBe(true);
      expect((await send(person, "POST", "/api/account/email/check", { email: "full2@scoreroost.test", code })).status).toBe(200);
    } finally {
      await run("DELETE FROM spend_day");
    }
  });

  it("is closed for the owner of the copy, for a stopped person, and where Cloudflare decides", async () => {
    const { person, user } = await signedIn("stopped@scoreroost.test");
    expect(await mayChangeEmail(env, user, "owner@scoreroost.test")).toBe(false);
    expect(await mayChangeEmail({ ...env, SIGN_IN: "cloudflare", ACCESS_TEAM: "t.cloudflareaccess.com", ACCESS_AUD: "a".repeat(64) }, user, "stopped@scoreroost.test")).toBe(false);
    await send(person, "POST", "/api/account/email", { email: "free2@scoreroost.test" });
    const code = codeIn(await mailTo("free2@scoreroost.test"));
    await run("INSERT INTO frozen_person (user, created) VALUES (?, 1)", user);
    for (const [path, body] of [["", {}], ["/check", { code }]] as const) expect((await send(person, "POST", `/api/account/email${path}`, { email: "free2@scoreroost.test", ...body })).body.error).toBe("fixed_email");
    expect((await send(person, "GET", "/api/account")).body.may_change_email).toBe(false);
  });
});

describe("the trace of a sign-in", () => {
  it("is one line with the time, without an address or a browser, and stays after the session is gone", async () => {
    const { person, user } = await signedIn("trace@scoreroost.test");
    await run("DELETE FROM session WHERE userId = ?", user);
    await person.signIn();
    const { results } = await env.DB.prepare("SELECT * FROM trail WHERE who = ?").bind(user).all<Record<string, unknown>>();
    expect(results).toEqual([1, 2].map(() => ({ id: expect.any(Number), workspace: user, app: null, who: user, via: null, what: "session.start", time: expect.any(Number) })));
    expect((await send(person, "GET", "/api/account")).body.sign_ins).toHaveLength(2);
    expect((await send(person, "GET", "/api/account/copy")).body).toMatchObject({ last_sign_in: { month: new Date().toISOString().slice(0, 7), warned: null }, your_changes: [{ what: "session.start" }, { what: "session.start" }] });
  });
});

describe("a login that nobody uses", () => {
  const DAY = 86_400_000;
  const NOW = Date.UTC(2029, 0, 15); // 24 whole months after December 2026.
  /** Somebody whose last sign-in was in this month, and who is signed out. */
  const quiet = async (name: string, month: string, studio = false) => {
    const { user } = await signedIn(`${name}@scoreroost.test`, studio);
    await run("DELETE FROM session WHERE userId = ?", user);
    await run("UPDATE last_sign_in SET month = ? WHERE user = ?", month, user);
    return user;
  };
  const there = async (user: string) => !!(await one("SELECT 1 FROM user WHERE id = ?", user));
  const told = () => mails.map(({ to }) => to.split("@")[0]).sort();
  beforeEach(async () => {
    for (const table of ["last_sign_in", "session", "member", "verification", "ops_audit"]) await run(`DELETE FROM ${table}`);
    await run('DELETE FROM "user"');
  });

  it("hears it 30 days before and then goes, and one that was used a month later stays", async () => {
    const [old, newer] = [await quiet("old", "2026-12"), await quiet("newer", "2027-02")];
    mails = [];
    expect(await endQuietLogins(env, NOW)).toBe("1 told, 0 deleted");
    expect(told()).toEqual(["old"]);
    expect(mails[0]!.text).toContain("We delete it on 14 February 2029");
    expect(await endQuietLogins(env, NOW + 29 * DAY)).toBe("1 told, 0 deleted"); // The other one, for March.
    expect(await there(old)).toBe(true);
    expect(await endQuietLogins(env, NOW + 30 * DAY)).toBe("0 told, 1 deleted");
    expect([await there(old), await there(newer)]).toEqual([false, true]);
    expect((await env.DB.prepare("SELECT what, target FROM ops_audit").all()).results).toEqual([{ what: "person.quiet", target: old }]);
    expect(mails.at(-1)).toMatchObject({ to: "old@scoreroost.test", subject: "Your ScoreRoost account was deleted" });
  });

  it("hears it in the end also behind a hundred addresses that take no mail", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    // They are the oldest, so they come first in the list.
    await env.DB.batch(Array.from({ length: 100 }, (_, i) => env.DB.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, '', ?1 || '@dead.example.test', 1, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`).bind(`dead-${i}`)));
    const user = await quiet("reached", "2026-01");
    mails = [];
    env.EMAIL.send = (async (sent: Mail) => (sent.to.endsWith("@dead.example.test") ? Promise.reject(new Error("no")) : void mails.push(sent))) as unknown as typeof env.EMAIL.send;
    // The order is by chance, and a day has mails for most of them only. 25 days without theirs is less than one chance in a million, also when a day has half.
    for (let day = 0; day < 25 && !told().includes("reached"); day++) {
      await endQuietLogins(env, NOW + day * DAY);
      for (const table of ["verification", "spend_day"]) await run(`DELETE FROM ${table}`); // The counts of that day.
    }
    expect(told()).toContain("reached");
    expect(await there(user)).toBe(true);
  });

  it("never goes when the mail did not go out, or when the copy sends none. The desk shows it", async () => {
    const user = await quiet("unheard", "2026-01");
    down = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const days of [0, 31, 62]) expect(await endQuietLogins(env, NOW + days * DAY)).toBe("0 told, 0 deleted");
    Object.assign(env, { MAIL_FROM: "" });
    expect(await endQuietLogins(env, NOW + 99 * DAY)).toBe("off");
    expect(await there(user)).toBe(true);
    expect(await quietNow(env, NOW)).toEqual({ months: 24, mail: false, deletes: false, people: [{ user, email: "unheard@scoreroost.test", month: "2026-01", warned: null, goes: null }], more: 0 });
  });

  it("stays for the owner of a studio, the owner of the copy, the admin of a studio without an owner, and whoever has a session or an agent", async () => {
    await quiet("boss", "2026-01", true);
    await quiet("owner", "2026-01"); // OPS_ROOT_EMAIL of the tests.
    const admin = await quiet("admin", "2026-01");
    await run("INSERT INTO workspace (id, name, created) VALUES ('no-owner', 'x', 0)");
    await run("INSERT INTO member VALUES ('no-owner', ?, 'admin', 0)", admin);
    await signedIn("here@scoreroost.test");
    await run("UPDATE last_sign_in SET month = '2026-01'");
    await run("UPDATE session SET expiresAt = '2030-01-01T00:00:00.000Z'");
    const withAgent = new Person("agent@scoreroost.test");
    await new Agent().ask(withAgent);
    const user = (await idOf("agent@scoreroost.test"))!;
    await run("DELETE FROM session WHERE userId = ?", user);
    await run("DELETE FROM member WHERE user = ?", user);
    await run("UPDATE last_sign_in SET month = '2026-01'");
    await run("UPDATE oauthRefreshToken SET expiresAt = '2030-01-01T00:00:00.000Z'");
    mails = [];
    expect(await endQuietLogins(env, NOW)).toBe("0 told, 0 deleted");
    await run("UPDATE oauthRefreshToken SET revoked = '2028-01-01T00:00:00.000Z'");
    expect(await endQuietLogins(env, NOW)).toBe("1 told, 0 deleted");
    expect(told()).toEqual(["agent"]);
  });

  it("stays when the person signs in after the mail, or gets a studio", async () => {
    const [back, boss] = [await quiet("back", "2026-01"), await quiet("later", "2026-01")];
    expect(await endQuietLogins(env, NOW)).toBe("2 told, 0 deleted");
    await new Person("back@scoreroost.test", false).signIn();
    expect(await one("SELECT warned FROM last_sign_in WHERE user = ?", back)).toEqual({ warned: null });
    await run("INSERT INTO workspace (id, name, created) VALUES ('hers', 'x', 0)");
    await run("INSERT INTO member VALUES ('hers', ?, 'owner', 0)", boss);
    await run("UPDATE last_sign_in SET month = '2028-12' WHERE user = ?", back);
    expect(await endQuietLogins(env, NOW + 31 * DAY)).toBe("0 told, 0 deleted");
  });

  it("hears it again after the database went back to before a sign-in: docs/RESTORE.md", async () => {
    const user = await quiet("restored", "2026-01");
    expect(await endQuietLogins(env, NOW)).toBe("1 told, 0 deleted");
    const old = (await one<{ month: string; warned: number }>("SELECT month, warned FROM last_sign_in WHERE user = ?", user))!;
    await new Person("restored@scoreroost.test", false).signIn();
    // The row of before is back, and the session is gone.
    await run("DELETE FROM session WHERE userId = ?", user);
    await run("UPDATE last_sign_in SET month = ?, warned = ? WHERE user = ?", old.month, old.warned, user);
    const step = /`(UPDATE last_sign_in SET [^`]+)`/.exec(RESTORE)![1]!;
    await run(step);
    expect(await endQuietLogins(env, NOW + 31 * DAY)).toBe("1 told, 0 deleted");
    expect(await there(user)).toBe(true);
    expect(await endQuietLogins(env, NOW + 61 * DAY)).toBe("0 told, 1 deleted");
  });

  it("goes by the setting of the desk. Off, or a service that ends, keeps everybody, and another number starts the warnings again", async () => {
    const user = await quiet("set", "2026-01");
    const desk = new Person("owner@scoreroost.test", false);
    await desk.signIn();
    for (const wrong of ["0", "5", "121", "", "24 ", "never"]) expect((await send(desk, "PATCH", "/api/ops/settings", { quiet_login_months: wrong })).status, wrong).toBe(400);
    // The page on the desk offers the months that the setting takes.
    for (let months = 0; months < 140; months++) expect(MONTHS.test(`${months}`), `${months}`).toBe(months >= QUIET_MONTHS.least && months <= QUIET_MONTHS.most);
    for (const right of ["6", "12", "99", "120", "off"]) expect(right).toMatch(MONTHS);
    expect((await send(desk, "PATCH", "/api/ops/settings", { quiet_login_months: "36" })).body.quiet_login_months).toBe("36");
    expect(await endQuietLogins(env, NOW)).toBe("1 told, 0 deleted"); // January 2026 and 36 months end on the first of February.
    expect((await send(desk, "PATCH", "/api/ops/settings", { quiet_login_months: "off" })).status).toBe(200);
    expect(await endQuietLogins(env, NOW + 60 * DAY)).toBe("off");
    await send(desk, "PATCH", "/api/ops/settings", { quiet_login_months: "24" });
    expect(await endQuietLogins(env, NOW + 60 * DAY)).toBe("1 told, 0 deleted"); // Told again, and not deleted by the old mail.
    expect(await setLastDay(env.DB, null, "2029-12-01", NOW)).toBe(null);
    expect(await endQuietLogins(env, NOW + 99 * DAY)).toBe("off");
    expect(await there(user)).toBe(true);
    expect((await send(desk, "GET", "/api/ops/quiet")).body).toMatchObject({ months: 24, deletes: false });
    expect((await send(new Person("x@scoreroost.test"), "GET", "/api/ops/quiet")).status).toBe(401);
    expect(await runJob(env, "logins", Date.now())).toBe(true);
  });
});

describe("a login that somebody added and nobody used", () => {
  const DAY = 86_400_000;
  const NOW = Date.UTC(2029, 0, 15);
  /** Made so many days before NOW. `proved`: they signed in. */
  const login = (name: string, days: number, proved = 0) => run(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, '', ?1 || '@added.test', ?2, ?3, ?3)`, name, proved, new Date(NOW - days * DAY).toISOString());
  const left = async () => (await env.DB.prepare(`SELECT id FROM "user" WHERE email GLOB '*@added.test' ORDER BY id`).all<{ id: string }>()).results.map(({ id }) => id);

  it("goes after 30 days, also when the desk turned the rest off. Never one that signed in, or that owns a studio", async () => {
    await run("INSERT INTO ops_setting (name, value) VALUES ('quiet_login_months', 'off')");
    await run("DELETE FROM ops_audit");
    for (const [name, days, proved] of [["young", 29, 0], ["old", 31, 0], ["used", 400, 1], ["boss", 31, 0]] as const) await login(name, days, proved);
    await madeStudio("bosses", "boss");
    await madeStudio("theirs");
    await run("INSERT INTO member VALUES ('theirs', 'old', 'admin', 0)");
    mails = [];
    expect(await endQuietLogins(env, NOW)).toBe("off, 1 never used");
    expect(await left()).toEqual(["boss", "used", "young"]);
    expect(await one("SELECT count(*) AS n FROM member WHERE user = 'old'")).toEqual({ n: 0 });
    expect((await env.DB.prepare("SELECT what, target FROM ops_audit").all()).results).toEqual([{ what: "person.unused", target: "old" }]);
    expect(await endQuietLogins(env, NOW + 2 * DAY)).toBe("off, 1 never used");
    expect(await left()).toEqual(["boss", "used"]);
    expect(mails).toEqual([]); // They never wanted to hear from us.
  });
});
