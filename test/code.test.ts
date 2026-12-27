import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { auth as connect } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../worker/app";
import { auth, newPeople, sealed } from "../worker/auth";
import { isThrowaway } from "../worker/inbox";
import { puzzleOf, sendCode } from "../worker/code";
import type { Door, Puzzle } from "../worker/contract";
import { takeMail } from "../worker/guard";
import { notify } from "../worker/mail";
import { PARTS, fits, solve } from "../worker/puzzle";
import { Agent, MCP, Person, SITE, call, countingLimit, worker } from "./agent";

/* Sign-in with a code by email. The mail service is pretended. Everything else is real. */

type Mail = { from: { email: string; name: string }; to: string; subject: string; text: string };
let mails: Mail[] = [];
const send = vi.fn(async (mail: Mail) => (mails.push(mail), { messageId: "1" }));
beforeEach(async () => {
  await settle(); // The mails of the test before.
  Object.assign(env, { EMAIL: { send }, MAIL_FROM: "sign-in@scoreroost.test" });
  send.mockClear();
  mails = [];
  // Each test starts with its full count of codes and a full day of places.
  await env.DB.prepare("DELETE FROM verification").run();
  await env.DB.prepare("DELETE FROM invite").run();
  await env.DB.prepare("DELETE FROM spend_day").run(); // And with a full day of mails.
  await places(100);
});

let homes = 0;
/** Addresses of their own, so that the limit that other files fill does not count here. */
const person = (email: string) =>
  Object.assign(new Person(email), {
    address: `198.51.100.${++homes}`,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const ctx = createExecutionContext();
      going.push(ctx);
      return app.fetch(new Request(input as RequestInfo, init), env, ctx);
    },
  });
const places = (n: number) => env.DB.prepare("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('sign_ups_per_day', ?)").bind(String(n)).run();
/** As if so many asks came this hour. */
const asksSoFar = (n: number) => env.DB.prepare("INSERT OR REPLACE INTO verification VALUES ('codes asked for', 'codes asked for', ?, ?, '2026-01-01', '2026-01-01')").bind(String(n), new Date(Date.now() + 1_800_000).toISOString()).run();
const userOf = (email: string) => env.DB.prepare('SELECT id FROM "user" WHERE email = ?').bind(email).first<string>("id");
const everything = async () => {
  const { results } = await env.DB.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'").all<{ name: string }>();
  return JSON.stringify(await Promise.all(results.map(async ({ name }) => [name, (await env.DB.prepare(`SELECT * FROM "${name}"`).all()).results])));
};
/** The requests whose work after the answer can still go on. */
const going: ExecutionContext[] = [];
/** Waits until all of that work is done, so that a mail that was not sent by then never comes. */
const settle = async () => void (await Promise.all(going.splice(0).map(waitOnExecutionContext)));

/** A puzzle as ours are, only smaller, so that the tests do not wait for it. */
const solved = async (email: string, { puzzle, bits }: Puzzle = puzzleOf(3)) => ({ puzzle, guesses: await solve(puzzle, email.trim().toLowerCase(), bits) });
const ask = async (who: Person, email = who.email) => who.post("/auth/code", { email, ...(await solved(email)) });
const check = (who: Person, code: string, email = who.email, more: object = {}) => who.post("/auth/code/check", { email, code, ...more });
const SENT = { sent: true, throwaway: false };
/** Asks for a code and reads it from the mail. */
async function codeByMail(who: Person) {
  const before = mails.length;
  expect((await ask(who)).status).toBe(200);
  await settle();
  expect(mails.length).toBeGreaterThan(before);
  return mails.at(-1)!.text.slice(0, 8);
}
const WRONG = "AAAAAAAA";
const ANY = [0, 1, 2, 3, 4, 5, 6, 7];
const why = async (res: Response) => [res.status, (await res.json<{ error?: string }>()).error];
const door = async (who?: Person) => (await (who ? who.open("/api/door") : worker(`${SITE}/api/door`))).json<Door>();

describe("the door", () => {
  it("says whether a code can be sent and whether a new person can join", async () => {
    expect(await door()).toEqual({ ready: true, open: true, again: expect.any(Number), invites: true, signed_in: false });
    await places(0);
    expect(await door()).toEqual({ ready: true, open: false, again: null, invites: true, signed_in: false });
    Object.assign(env, { MAIL_FROM: "" });
    expect(await door()).toMatchObject({ ready: false });
    expect((await ask(person("ann@scoreroost.test"))).status).toBe(404);
    // A code can still be there: whoever runs a copy without email makes one. test/install.test.ts.
    expect(await why(await check(person("ann@scoreroost.test"), WRONG))).toEqual([400, "wrong_code"]);
  });

  it("opens none of Better Auth's own routes for codes", async () => {
    const paths = ["/email-otp/send-verification-otp", "/email-otp/check-verification-otp", "/email-otp/verify-email", "/sign-in/email-otp", "/email-otp/request-password-reset", "/email-otp/reset-password", "/email-otp/request-email-change", "/email-otp/change-email", "/forget-password/email-otp"];
    const who = person("ann@scoreroost.test");
    for (const path of paths) for (const method of ["GET", "POST"]) expect((await who.open(`/auth${path}`, { method, headers: { Origin: SITE } })).status, `${method} ${path}`).toBe(404);
  });
});

describe("the puzzle", () => {
  it("is real work, for one address, and works once", async () => {
    const ann = person("ann@scoreroost.test");
    const res = await ann.open("/auth/puzzle");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const puzzle = await res.json<Puzzle>();
    expect(puzzle.bits).toBe(9);
    const answer = await solved(ann.email, puzzle);
    // The same answer for another address is no answer. Nor is one right guess eight times, or the right ones in another order.
    const { guesses } = answer;
    for (const wrong of [Array(8).fill(guesses[0]), guesses.toReversed(), [...guesses.slice(0, 7), guesses[7]! + 1]]) expect(await fits(puzzle.puzzle, ann.email, 9, wrong)).toBe(false);
    expect(await why(await ann.post("/auth/code", { email: "bob@scoreroost.test", ...answer }))).toEqual([403, "bot_check"]);
    expect((await ann.post("/auth/code", { email: ann.email, ...answer })).status).toBe(200);
    expect(await why(await ann.post("/auth/code", { email: ann.email, ...answer }))).toEqual([403, "bot_check"]);
  });

  it("tells of each part that is done, once, and gives the same answer", async () => {
    const { puzzle, bits } = puzzleOf(6);
    const done: number[] = [];
    const guesses = await solve(puzzle, "ann@scoreroost.test", bits, (n) => done.push(n));
    expect(done.at(-1)).toBe(PARTS);
    expect(done).toEqual([...new Set(done)].sort((a, b) => a - b)); // It only rises.
    expect(guesses).toEqual(await solve(puzzle, "ann@scoreroost.test", bits));
    expect(await fits(puzzle, "ann@scoreroost.test", bits, guesses)).toBe(true);
  });

  it("is ours only: no other end, size, number or seal", async () => {
    const who = person("ann@scoreroost.test");
    const { puzzle } = puzzleOf(0); // Any guess solves it.
    const [until, , id, seal] = puzzle.split(".");
    const wrong = [`${Number(until) + 1}.0.${id}.${seal}`, `${until}.00.${id}.${seal}`, `${until}.0.${crypto.randomUUID()}.${seal}`, `${until}.0.${id}.${"A".repeat(43)}`, `${until}.0.${id}`, "x", "", "...", puzzleOf(0, Date.now() - 1).puzzle];
    for (const one of wrong) expect(await why(await who.post("/auth/code", { email: who.email, puzzle: one, guesses: ANY })), one).toEqual([403, "bot_check"]);
    // Nor something else that we sealed.
    expect(await why(await who.post("/auth/code", { email: who.email, puzzle: `x.${sealed("x")}`, guesses: ANY }))).toEqual([403, "bot_check"]);
    await settle();
    expect(mails).toEqual([]);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM verification").first("n")).toBe(0); // A failed one leaves nothing.
    expect((await who.post("/auth/code", { email: who.email, puzzle, guesses: ANY })).status).toBe(200);
  });

  it("grows as the hour's asks run out, and never for a closed sign-up", async () => {
    const sizes = [];
    for (const n of [0, 33, 34, 67, 99, 100]) {
      await asksSoFar(n);
      sizes.push((await (await person("x@else.test").open("/auth/puzzle")).json<Puzzle>()).bits);
    }
    expect(sizes).toEqual([9, 9, 10, 11, 11, 11]);
    await places(0);
    expect((await (await person("x@else.test").open("/auth/puzzle")).json<Puzzle>()).bits).toBe(9);
  });
});

describe("a code by email", () => {
  it("opens an account for anybody, and signs them in", async () => {
    const ann = person("ann@else.test");
    const asked = await ask(ann, " Ann@Else.test ");
    expect([asked.status, await asked.json()]).toEqual([200, SENT]);
    await vi.waitFor(() => expect(mails.length).toBe(1));
    const [mail] = mails;
    const code = mail!.text.slice(0, 8);
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(mail).toMatchObject({ from: { email: "sign-in@scoreroost.test", name: "ScoreRoost" }, to: ann.email, subject: "Your ScoreRoost sign-in code" });
    expect(mail!.text).not.toMatch(/https?:/);
    expect(mail!.text).toContain("Type it only on the page where you asked for it. Never give it to anyone, not even to a coding agent.");

    // Neither the code nor the address is in its row, and it lasts 10 minutes.
    const { results } = await env.DB.prepare("SELECT identifier, value, expiresAt, createdAt FROM verification").all<{ identifier: string; value: string; expiresAt: string; createdAt: string }>();
    expect(JSON.stringify(results)).not.toContain(code);
    expect(JSON.stringify(results)).not.toContain("else.test");
    const row = results.find(({ value }) => value.endsWith(":0"))!;
    expect(Math.round((Date.parse(row.expiresAt) - Date.parse(row.createdAt)) / 1000)).toBe(600);
    expect(await userOf(ann.email)).toBe(null); // Asking makes no account.

    const res = await check(ann, ` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `); // As a person types it.
    expect([res.status, await res.json()]).toEqual([200, { url: `${SITE}/app` }]); // No token in the answer.
    expect([...ann.cookies.keys()]).toEqual(["__Host-scoreroost.session_token"]);
    expect((await ann.open("/api/me")).status).toBe(200);
    expect(await door(ann)).toMatchObject({ signed_in: true });
    // The second time it is the same person.
    const id = await userOf(ann.email);
    const again = person(ann.email);
    expect((await check(again, await codeByMail(again))).status).toBe(200);
    expect(await userOf(ann.email)).toBe(id);
  });

  it("reads nothing that is not a call of our own page", async () => {
    const who = person("ann@scoreroost.test");
    const answer = { puzzle: "x", guesses: ANY };
    for (const body of [{ email: who.email }, { email: "not an address", ...answer }, { email: who.email, ...answer, name: "x" }, { email: who.email, puzzle: "x".repeat(121), guesses: ANY }, { email: who.email, puzzle: "x", guesses: [0, 1, 2, 3, 4, 5, 6, 7.5] }, { email: who.email, puzzle: "x", guesses: ANY.slice(1) }])
      expect(await why(await who.post("/auth/code", body))).toEqual([400, "bad_request"]);
    for (const body of [{ email: who.email, code: "1234567" }, { email: who.email, code: WRONG, rememberMe: true }, { email: who.email }, { code: WRONG }]) expect(await why(await who.post("/auth/code/check", body))).toEqual([400, "bad_request"]);
    expect((await who.post("/auth/code", { email: who.email, puzzle: "x".repeat(9000) })).status).toBe(413);
    for (const Origin of ["https://evil.test", "null"]) {
      expect(await why(await who.post("/auth/code", { email: who.email, ...answer }, { Origin }))).toEqual([403, "forbidden"]);
      expect(await why(await who.post("/auth/code/check", { email: who.email, code: WRONG }, { Origin }))).toEqual([403, "forbidden"]);
    }
  });

  it("answers the same for every address, before it looks at it", async () => {
    await person("ann@scoreroost.test").signIn();
    await places(0);
    let sentAt = 0;
    send.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => ((sentAt = Date.now()), resolve({ messageId: "late" })), 1500)));
    // The mail to a known person hangs, and the answer is there all the same.
    const known = await ask(person("ann@scoreroost.test"));
    expect(sentAt).toBe(0);
    await vi.waitFor(() => expect(sentAt).toBeGreaterThan(0));
    const unknown = await ask(person("eve@evil.test"));
    expect([known.status, await known.json(), unknown.status, await unknown.json()]).toEqual([200, SENT, 200, SENT]);
    await settle();
    expect(send).toHaveBeenCalledOnce();
    expect(await everything()).not.toMatch(/eve@/);
    // And a guess for an address without a code says what a wrong guess says.
    for (const who of [person("eve@evil.test"), person("ann@scoreroost.test")]) expect(await why(await check(who, WRONG))).toEqual([400, "wrong_code"]);
  });

  it("takes the newest code only, once, and for its 10 minutes", async () => {
    const ann = person("ann@scoreroost.test");
    const old = await codeByMail(ann);
    const code = await codeByMail(ann);
    expect(await why(await check(ann, old))).toEqual([400, "wrong_code"]);
    expect((await check(ann, code)).status).toBe(200);
    expect(await why(await check(person(ann.email), code))).toEqual([400, "wrong_code"]);
    const late = person(ann.email);
    const last = await codeByMail(late);
    await env.DB.prepare("UPDATE verification SET expiresAt = ?").bind(new Date(Date.now() - 1000).toISOString()).run();
    expect(await why(await check(late, last))).toEqual([400, "wrong_code"]);
    expect((await late.open("/api/me")).status).toBe(401);
  });

  it("cannot be used up by a stranger, whatever they guess or ask for", async () => {
    const bob = person("bob@scoreroost.test");
    const code = await codeByMail(bob);
    const eve = person("eve@evil.test");
    for (let i = 0; i < 12; i++) expect(await why(await check(eve, WRONG, bob.email))).toEqual([400, "wrong_code"]);
    expect((await check(bob, code)).status).toBe(200);

    // Eve asks for all the codes that Bob can get. The newest one is in his inbox, and works as long as no other can be sent.
    await env.DB.prepare("DELETE FROM verification").run();
    mails = [];
    for (let i = 0; i < 5; i++) await ask(eve, bob.email);
    await settle();
    expect(mails.length).toBe(3);
    const back = person(bob.email);
    expect((await ask(back)).status).toBe(200);
    await settle();
    expect(mails.length).toBe(3);
    const ends = async (sql: string) => Date.parse((await env.DB.prepare(sql).first<string>("at"))!);
    // The count ends no later than the code, so he is never without one.
    expect(await ends("SELECT min(expiresAt) AS at FROM verification WHERE identifier GLOB 'codes:*'")).toBeLessThanOrEqual(await ends("SELECT max(expiresAt) AS at FROM verification WHERE value GLOB '*:0'"));
    expect((await check(back, mails.at(-1)!.text.slice(0, 8))).status).toBe(200);
  });

  it("gives a place back for a mail that did not go out, and all of them after a sign-in", async () => {
    const ann = person("ann@scoreroost.test");
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    send.mockRejectedValueOnce(new Error("down"));
    await ask(ann);
    await settle();
    expect(said).toHaveBeenCalled();
    said.mockRestore();
    for (let i = 0; i < 2; i++) await codeByMail(ann);
    expect((await check(ann, await codeByMail(ann))).status).toBe(200);
    await codeByMail(person(ann.email)); // The fourth mail in ten minutes, because the third one signed them in.
  });

  it("slows down one caller who asks or guesses again and again", async () => {
    const limit = countingLimit("LIMIT_OPEN");
    const eve = person("eve@evil.test");
    const tries: number[] = [];
    for (let i = 0; i < 3; i++) tries.push((await ask(eve)).status);
    expect(tries).toEqual([200, 200, 429]);
    expect(await why(await check(eve, WRONG))).toEqual([429, "slow_down"]);
    expect((await eve.open("/api/door")).status).toBe(429);
    expect((await ask(person("eve@evil.test"))).status).toBe(200);
    limit.mockRestore();
  });

  it("logs a mail that did not go out, without the address or the code", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    send.mockImplementationOnce(async (mail) => {
      mails.push(mail);
      throw Object.assign(new Error(`cannot send to ${mail.to}`), { code: "E_DELIVERY_FAILED" });
    });
    await ask(person("ann@scoreroost.test"));
    await settle();
    expect(said).toHaveBeenCalled();
    const lines = said.mock.calls.flat().join("\n");
    said.mockRestore();
    expect(lines).toContain('"event":"mail_failed","name":"E_DELIVERY_FAILED"');
    expect(lines).not.toMatch(/ann@|cannot send/);
    expect(lines).not.toContain(mails[0]!.text.slice(0, 8));
  });
});

describe("who may join", () => {
  it("is as many a day as the owner says. Who has an account comes back at any time", async () => {
    await places(2);
    const [gus, hal, ida] = [person("gus@else.test"), person("hal@else.test"), person("ida@else.test")];
    await gus.signIn();
    const agent = new Agent();
    await agent.ask(gus);
    await person(gus.email).signIn(); // Somebody who comes back takes no place.
    await hal.signIn();
    expect((await hal.open("/api/me")).status).toBe(200);

    // The day is full now, also for a code that was sent before.
    expect((await ida.signIn()).error).toBe("sign_up_closed");
    expect(await userOf(ida.email)).toBe(null);
    await ask(ida);
    await settle();
    expect(mails.filter(({ to }) => to === ida.email)).toEqual([]);
    expect(await everything()).not.toContain("ida@");
    expect(await door()).toMatchObject({ open: false });

    await places(0);
    expect((await person(gus.email).signIn()).to!.pathname).toBe("/app");
    expect([(await gus.open("/api/me")).status, (await call(agent.store.tokens.access_token)).status]).toEqual([200, 200]);
    // Whoever we stopped is out at once.
    await env.DB.prepare("INSERT INTO frozen_person SELECT id, 1 FROM user WHERE email = ?").bind(gus.email).run();
    expect(await why(await gus.open("/api/apps"))).toEqual([403, "frozen"]);
    expect((await call(agent.store.tokens.access_token)).status).toBe(401);
  });

  it("is always the owner, also when sign-up is closed", async () => {
    await places(0);
    const owner = person("Owner@ScoreRoost.test");
    const res = await check(owner, await codeByMail(owner));
    expect(res.status).toBe(200);
    expect(await (await owner.open("/api/me")).json()).toMatchObject({ ops: true });
  });

  it("is nobody with a temporary address, and the page can say so to everybody alike", async () => {
    for (const email of ["x@mailinator.com", "x@MAILINATOR.com", "x@sub.mailinator.com", "x@0-mail.com"]) expect(isThrowaway(email), email).toBe(true);
    // Real ones, the relays of Apple, Firefox and DuckDuckGo, and a domain that only ends like a bad one.
    for (const email of ["x@gmail.com", "x@proton.me", "x@privaterelay.appleid.com", "x@mozmail.com", "x@duck.com", "x@my-mailinator.com", "x@mailinator.com.example.org", "mailinator.com@example.org", "x@com"]) expect(isThrowaway(email), email).toBe(false);

    const who = person("x@mailinator.com");
    expect(await (await ask(who)).json()).toEqual({ sent: true, throwaway: true });
    await settle();
    expect(mails).toEqual([]);
    expect((await who.signIn()).error).toBe("sign_up_closed");
    expect(await newPeople(env.DB)).toMatchObject({ asked: 0, open: true }); // It took nothing from the day.
    // Somebody whose domain came on the list later keeps their account.
    const old = person("old@else.test");
    await old.signIn();
    await env.DB.prepare("UPDATE user SET email = 'old@mailinator.com' WHERE email = 'old@else.test'").run();
    const back = person("old@mailinator.com");
    expect((await check(back, await codeByMail(back))).status).toBe(200);
  });

  it("gets no code when the hour's asks are used up, and the owner hears of it once", async () => {
    await env.DB.prepare("DELETE FROM ops_alert").run();
    await person("ann@scoreroost.test").signIn();
    await asksSoFar(98);
    await codeByMail(person("new@else.test"));
    await codeByMail(person("ann@scoreroost.test"));
    expect(await door()).toMatchObject({ open: false });
    const { again } = await door();
    expect([again! - Date.now() <= 3_600_000, again! % 3_600_000 === 0]).toEqual([true, true]);
    mails = [];
    for (let i = 0; i < 3; i++) expect((await ask(person(`s${i}@else.test`))).status).toBe(200);
    await settle();
    expect(mails.map(({ to, subject }) => [to, subject])).toEqual([[env.OPS_ROOT_EMAIL, "ScoreRoost: new people cannot join right now"]]);
    expect(mails[0]!.text).not.toContain("else.test");
    // Who has an account still gets theirs, and so does the owner.
    await codeByMail(person("ann@scoreroost.test"));
    await codeByMail(person(env.OPS_ROOT_EMAIL));
    // The next hour starts anew.
    await env.DB.prepare("UPDATE verification SET expiresAt = '2026-01-01' WHERE id = 'codes asked for'").run();
    await codeByMail(person("next@else.test"));
    expect(await newPeople(env.DB)).toMatchObject({ asked: 0.01, open: true });
  });

  it("shows the same to somebody who counts along, whoever they ask for", async () => {
    await person("ann@scoreroost.test").signIn();
    const seen: (number | boolean)[][] = [];
    for (const email of ["ann@scoreroost.test", "nobody@else.test"]) {
      await asksSoFar(33);
      await ask(person(email));
      await settle();
      seen.push([(await (await person("eve@evil.test").open("/auth/puzzle")).json<Puzzle>()).bits]);
      await asksSoFar(99);
      await ask(person(email));
      await settle();
      seen.at(-1)!.push((await door()).open);
    }
    expect(seen).toEqual([[10, false], [10, false]]);
  });

  it("gets 20 codes a day at one address, then one an hour that works for the hour, and a sign-in does not start the day again", async () => {
    await person("ann@scoreroost.test").signIn();
    const day = () => env.DB.prepare("SELECT value + 0 AS n FROM verification WHERE identifier GLOB 'codes of the day:*'").first<number>("n");
    await codeByMail(person("ann@scoreroost.test"));
    expect(mails.at(-1)!.text).toContain("It works once, for 10 minutes.");
    expect(await day()).toBe(1);
    await env.DB.prepare("UPDATE verification SET value = '20' WHERE identifier GLOB 'codes of the day:*'").run();
    await codeByMail(person("ann@scoreroost.test"));
    expect(mails.at(-1)!.text).toContain("It works once, for 60 minutes.");
    const ann = person("ann@scoreroost.test");
    expect((await check(ann, mails.at(-1)!.text.slice(0, 8))).status).toBe(200);
    expect(await day()).toBe(20);
    mails.length = 0;
    await ask(person("ann@scoreroost.test"));
    await settle();
    expect(mails).toEqual([]);
    await env.DB.prepare("UPDATE verification SET expiresAt = '2020-01-01T00:00:00.000Z' WHERE identifier GLOB 'code of the hour:*'").run(); // An hour.
    await codeByMail(person("ann@scoreroost.test"));
  });

  it("gets a few codes in one inbox, whatever stands after the +, and nobody else can use those up", async () => {
    for (let i = 0; i < 5; i++) await ask(person(`bob+${i}@else.test`));
    await settle();
    expect(mails.map(({ to }) => to)).toEqual([0, 1, 2].map((i) => `bob+${i}@else.test`));
    const bob = person("bob@else.test");
    expect((await check(bob, await codeByMail(bob))).status).toBe(200);
  });

  it("is nobody whom we froze and who deleted the account, for a year, also with a tag in the address", async () => {
    const cat = person("cat@scoreroost.test");
    await cat.signIn();
    await cat.open("/api/me");
    await env.DB.prepare("UPDATE workspace SET frozen = 1 WHERE id = (SELECT workspace FROM member m JOIN user u ON u.id = m.user WHERE u.email = ?)").bind(cat.email).run();
    expect((await cat.open("/api/account", { method: "DELETE", body: JSON.stringify({ email: cat.email }), headers: { Origin: SITE, "Content-Type": "application/json", "Sec-Fetch-Mode": "cors" } })).status).toBe(200);
    expect(await userOf(cat.email)).toBe(null);
    await settle();
    mails = [];
    for (const email of [cat.email, "cat+new@scoreroost.test"]) {
      const again = person(email);
      await ask(again);
      await settle();
      expect([(await again.signIn()).error, mails, await userOf(email)]).toEqual(["sign_up_closed", [], null]);
    }
    expect(await everything()).not.toContain(cat.email);
    await env.DB.prepare("UPDATE barred SET until = 1").run();
    expect((await person(cat.email).signIn()).to!.pathname).toBe("/app");
  });

  it("knows one inbox of Gmail behind its dots and its other name, for the bar too", async () => {
    const bad = person("bad.guy@gmail.com");
    await bad.signIn();
    await env.DB.prepare("INSERT INTO frozen_person SELECT id, 1 FROM user WHERE email = ?").bind(bad.email).run();
    expect((await bad.open("/api/account", { method: "DELETE", body: JSON.stringify({ email: bad.email }), headers: { Origin: SITE, "Content-Type": "application/json" } })).status).toBe(200);
    for (const email of ["bad.guy@gmail.com", "badguy@gmail.com", "bad.guy@googlemail.com", "b.adguy+x@googlemail.com"]) expect((await person(email).signIn()).error, email).toBe("sign_up_closed");
    expect((await person("badguy@else.test").signIn()).error).toBeUndefined();
  });

  it("is one of two people who take the last place at the same moment", async () => {
    await places(1);
    const [jo, kim] = [person("jo@else.test"), person("kim@else.test")];
    const codes = [await codeByMail(jo), await codeByMail(kim)];
    const results = await Promise.all([why(await check(jo, codes[0]!)), why(await check(kim, codes[1]!))]);
    expect(results.sort()).toEqual([[200, undefined], [403, "sign_up_closed"]]);
    expect(await env.DB.prepare('SELECT count(*) AS n FROM "user" WHERE email IN (?, ?)').bind(jo.email, kim.email).first("n")).toBe(1);
  });
});

describe("a stranger who asks for the codes of others", () => {
  const MINUTE = 60_000;
  const owner = env.OPS_ROOT_EMAIL;
  beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2041-03-05T00:00:30Z") }));
  afterEach(() => void vi.useRealTimers());
  const codeIn = ({ text }: Mail) => text.slice(0, 8);
  const mailsToday = async () => (await env.DB.prepare("SELECT sum(mails) AS n FROM spend_day").first<number>("n")) ?? 0;
  /** Whether the newest mail to this address has a code that would open it now. */
  const works = async (email: string) => {
    const code = codeIn(mails.filter(({ to }) => to === email).at(-1)!);
    return !!(await env.DB.prepare("SELECT 1 FROM verification WHERE value GLOB ? || ':*' AND expiresAt > ?").bind(sealed(code), new Date().toISOString()).first());
  };

  it.each([["the owner", owner], ["somebody with an account", "ann@scoreroost.test"]])("never leaves %s without a code that works, and sends 20 a day and one an hour", async (_, email) => {
    await person(email).signIn();
    for (let minute = 0; minute < 26 * 60; minute += 5) {
      await sendCode(env, email); // The person asks, or the stranger. Nobody can tell which.
      expect([minute, await works(email)]).toEqual([minute, true]);
      for (let i = 0; i < 3; i++) await sendCode(env, email);
      vi.setSystemTime(Date.now() + 5 * MINUTE);
    }
    // Two days have begun.
    expect(mails.length).toBeLessThanOrEqual(2 * 20 + 26);
    // One that the stranger caused lets the person in.
    vi.setSystemTime(Date.now() - 4 * MINUTE);
    expect((await check(person(email), codeIn(mails.at(-1)!))).status).toBe(200);
  });

  it("takes nothing from the mails of the others with the owner's", async () => {
    for (let i = 0; i < 60; i++) {
      await sendCode(env, owner);
      vi.setSystemTime(Date.now() + 10 * MINUTE);
    }
    expect(mails.length).toBeGreaterThan(20);
    expect(await mailsToday()).toBe(0);
  });

  it("cannot get mails without end by signing in again and again", async () => {
    const eve = "eve@scoreroost.test";
    await person(eve).signIn();
    for (let i = 0; i < 40; i++) {
      const before = mails.length;
      await sendCode(env, eve);
      if (mails.length > before) expect((await check(person(eve), codeIn(mails.at(-1)!))).status).toBe(200);
    }
    expect(mails.length).toBe(21);
    expect([await takeMail(env.DB, "last"), await takeMail(env.DB, "usual")]).toEqual([true, true]);
  });

  it("keeps nobody out who has an account by using up the mails, and leaves the ones for notices", async () => {
    await person("ann@scoreroost.test").signIn();
    await sendCode(env, "ann@scoreroost.test");
    while (await takeMail(env.DB, "last"));
    const used = await mailsToday();
    await sendCode(env, "new@else.test");
    expect(mails.map(({ to }) => to)).toEqual(["ann@scoreroost.test"]);
    await sendCode(env, "ann@scoreroost.test");
    expect(mails.at(-1)!.text).toContain("for 60 minutes");
    // Another ask ends no code that is in an inbox.
    for (let i = 0; i < 5; i++) await sendCode(env, "ann@scoreroost.test");
    expect([mails.length, await works("ann@scoreroost.test")]).toEqual([2, true]);
    expect([await mailsToday(), await takeMail(env.DB, "usual")]).toEqual([used, true]);
    // The owner of a new copy has no account yet.
    await env.DB.prepare('DELETE FROM "user" WHERE email = ?').bind(owner).run();
    await sendCode(env, owner);
    expect(mails.at(-1)!.to).toBe(owner);
  });
});

describe("an invite while sign-up is closed", () => {
  /** Ann, who has a studio, and what she writes into the table by inviting somebody. */
  async function host(email = "ann@scoreroost.test") {
    const ann = person(email);
    await ann.signIn();
    await ann.open("/api/me");
    const row = await env.DB.prepare("SELECT m.workspace, m.user FROM member m JOIN user u ON u.id = m.user WHERE u.email = ?").bind(email).first<{ workspace: string; user: string }>();
    await places(0);
    const invite = (to: string, expires = Date.now() + 86_400_000) => env.DB.prepare("INSERT INTO invite VALUES (?, ?, ?, 'viewer', ?, 1, ?)").bind(crypto.randomUUID(), row!.workspace, to, row!.user, expires).run();
    return { ...row!, invite };
  }
  const rows = () => env.DB.prepare("SELECT count(*) AS n FROM verification").first<number>("n");
  /** Asks, and says how many mails that sent. */
  const mailsFor = async (...emails: string[]) => {
    await settle();
    mails = [];
    for (const email of emails) expect(await (await ask(person(email))).json()).toMatchObject({ sent: true }); // The page hears the same each time.
    await settle();
    return mails.length;
  };

  it("lets its address in with a code, and nobody else", async () => {
    const { invite } = await host();
    await invite("new@else.test");
    const before = await rows();
    expect(await mailsFor("other@else.test", "new+1@else.test")).toBe(0);
    expect(await rows()).toBe(before); // No code, no count, and no line for the two solved puzzles: a flood while nobody can join writes nothing.
    expect((await person("other@else.test").signIn()).error).toBe("sign_up_closed");
    const guest = person("new@else.test");
    expect((await check(guest, await codeByMail(guest))).status).toBe(200);
    expect((await guest.open("/api/me")).status).toBe(200);
    expect(await userOf("new@else.test")).not.toBe(null);
  });

  it("counts only while it works, and in a studio that takes people", async () => {
    const { invite, workspace } = await host();
    await invite("late@else.test", Date.now() - 1);
    await invite("x@mailinator.com");
    await invite("soon@else.test");
    expect(await mailsFor("late@else.test", "x@mailinator.com")).toBe(0);
    for (const email of ["late@else.test", "x@mailinator.com"]) expect((await person(email).signIn()).error, email).toBe("sign_up_closed");
    // The studio is frozen, or the service has a last day.
    await env.DB.prepare("UPDATE workspace SET frozen = 1 WHERE id = ?").bind(workspace).run();
    expect([await mailsFor("soon@else.test"), (await person("soon@else.test").signIn()).error]).toEqual([0, "sign_up_closed"]);
    await env.DB.prepare("UPDATE workspace SET frozen = NULL WHERE id = ?").bind(workspace).run();
    await env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES ('last_day', '2099-01-01')").run();
    expect(await door()).toMatchObject({ open: false, invites: false });
    expect([await mailsFor("soon@else.test"), (await person("soon@else.test").signIn()).error]).toEqual([0, "sign_up_closed"]);
    await env.DB.prepare("DELETE FROM ops_setting WHERE name = 'last_day'").run();
    expect(await mailsFor("soon@else.test")).toBe(1);
  });

  it("is no way to send mail to strangers: 5 a day to one address, 20 a day for one person's invites", async () => {
    const { invite } = await host();
    const guests = Array.from({ length: 21 }, (_, i) => `guest${i}@else.test`);
    for (const guest of guests) await invite(guest);
    const again = () => env.DB.prepare("DELETE FROM verification WHERE id GLOB 'codes:*'").run(); // Ten minutes later.
    expect(await mailsFor(...Array(4).fill(guests[0]))).toBe(3);
    await again();
    expect(await mailsFor(...Array(3).fill(guests[0]))).toBe(2);
    await again();
    expect(await mailsFor(guests[0]!)).toBe(0);
    expect(await mailsFor(...guests.slice(1))).toBe(15);
    // Another person's invites have a count of their own.
    await places(100);
    const other = await host("dan@scoreroost.test");
    await other.invite("friend@else.test");
    expect(await mailsFor("friend@else.test")).toBe(1);
    // The first person's count is full. An invite of theirs, also a newer one, does not stop the other person's.
    await other.invite("both@else.test");
    await env.DB.prepare("UPDATE invite SET created = 0 WHERE email = 'both@else.test'").run();
    await invite("both@else.test");
    expect(await mailsFor("both@else.test")).toBe(1);
  });
});

describe("an agent and the security mails", () => {
  it("goes on to the approval after a code, and tells the person about an agent that may write", async () => {
    const ann = person("ann@scoreroost.test");
    const agent = new Agent();
    await connect(agent, { serverUrl: MCP, fetchFn: worker as typeof fetch });
    const signin = new URL((await ann.open(agent.url!)).headers.get("Location")!, SITE);
    expect(signin.pathname).toBe("/signin");
    const oauth_query = signin.search.slice(1);
    const code = await codeByMail(ann);
    expect(await why(await check(ann, code, ann.email, { oauth_query: oauth_query.replace("state-1", "state-2") }))).toEqual([400, "sign_in_expired"]);
    const res = await check(ann, code, ann.email, { oauth_query });
    const page = new URL((await res.json<{ url: string }>()).url, SITE);
    expect([res.status, page.pathname]).toEqual([200, "/connect"]);
    mails = [];
    const asked = page.searchParams.get("scope")!.split(" ");
    const yes = (scope?: string) => ann.post("/auth/oauth2/consent", { accept: true, oauth_query: page.search.slice(1), scope });
    expect((await yes()).status).toBe(400); // A yes that doesn't say what for gives nothing.
    const consent = await yes(asked.filter((name) => name !== "manage").join(" ")); // "Set up and read", as our page sends it.
    const back = new URL((await consent.json<{ url: string }>()).url);
    await connect(agent, { serverUrl: MCP, fetchFn: worker as typeof fetch, authorizationCode: back.searchParams.get("code")!, iss: back.searchParams.get("iss")! });
    expect((await call(agent.store.tokens.access_token)).status).toBe(200);
    await vi.waitFor(() => expect(mails.map((mail) => [mail.to, mail.subject])).toEqual([[ann.email, "An agent can now change your apps"]]));

    // An agent that may only read, and one that was refused, are no news.
    mails = [];
    await new Agent("reader").ask(ann, { write: false });
    await new Agent("refused").ask(ann, { accept: false });
    await settle();
    expect(mails).toEqual([]);
    // One that may manage everything is another mail.
    await new Agent("manager").ask(ann, { manage: true });
    await vi.waitFor(() => expect(mails.map((mail) => mail.subject)).toEqual(["An agent can now manage everything"]));
  });

  it("tells about a key and a deleted account, and says nothing when it cannot send", async () => {
    for (const email of ["ann@scoreroost.test", "dan@scoreroost.test"]) await person(email).signIn();
    await notify(env, (await userOf("ann@scoreroost.test"))!, "key");
    await notify(env, { email: "left@scoreroost.test" }, "deleted");
    await notify(env, "no-such-person", "key");
    expect(mails.map((mail) => [mail.to, mail.subject])).toEqual([["ann@scoreroost.test", "A new secret key for your app"], ["left@scoreroost.test", "Your ScoreRoost account was deleted"]]);
    expect(mails.map((mail) => mail.text).join()).not.toMatch(/https?:/);
    // A loop that makes and stops keys sends 5 mails an hour at most.
    for (let i = 0; i < 6; i++) await notify(env, (await userOf("dan@scoreroost.test"))!, "key");
    expect(mails.filter((mail) => mail.to === "dan@scoreroost.test").length).toBe(5);
    // Those took nothing from the mails about stopped keys and ended agents.
    for (const what of ["key_revoked", "key_down", "agent_ended"] as const) expect(await notify(env, (await userOf("dan@scoreroost.test"))!, what), what).toBe(true);
    expect(mails.map((mail) => mail.text).join()).not.toMatch(/https?:/);
    Object.assign(env, { MAIL_FROM: "" });
    await notify(env, { email: "ann@scoreroost.test" }, "key");
    expect(mails.length).toBe(10);
  });
});

it("works on the address of this machine, with the settings of wrangler.jsonc and no sender", async () => {
  const ctx = createExecutionContext();
  const res = await app.fetch(new Request(`${SITE}/api/door`), { ...env, MAIL_FROM: "" }, ctx);
  await waitOnExecutionContext(ctx);
  expect(await res.json()).toEqual({ ready: false, open: true, again: expect.any(Number), invites: true, signed_in: false });
  expect(await auth.api.getSession({ headers: new Headers() })).toBe(null);
});
