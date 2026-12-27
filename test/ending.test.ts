import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createHash, randomBytes } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { wrongLastDay } from "../src/ops/normal";
import { endingOf } from "../src/studios";
import { appObject } from "../worker/app-object";
import { DAY, dateOf } from "../worker/app-object/store";
import { type App, addKey, createApp, createTestApp } from "../worker/apps";
import type { Apps, OpsEnding, WorkspaceLine } from "../worker/contract";
import { MAILS_A_DAY, WORD, endingNow, setLastDay } from "../worker/ending";
import { endOf, isOver } from "../worker/last-day";
import { notify } from "../worker/mail";
import { addPublicKey } from "../worker/public-keys";
import { moveStudios } from "../worker/studio-state";
import { Agent, Person, SITE, api, madeStudio, saidBy, worker } from "./agent";

/* The end of the service: worker/ending.ts. The time moves by hand. The job runs at 03:15 UTC. */

const T0 = Date.parse("2027-03-01T03:15:00Z");
const LAST = "2027-04-10"; // 40 days after the start.
const END = Date.parse("2027-04-11T00:00:00Z");
type Mail = { to: string; subject: string; text: string };
const post = { sent: [] as Mail[], fails: (_: Mail) => false };
const boss = new Person("owner@scoreroost.test", false);

const first = <T>(query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).first<T>();
const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
/** Moves the clock. Everybody who is signed in did that just now. */
const go = async (time: number) => {
  vi.setSystemTime(time);
  await run("UPDATE session SET createdAt = ?1, updatedAt = ?1, expiresAt = ?2", new Date(time).toISOString(), new Date(time + 7 * DAY).toISOString());
};
const job = async (time: number) => (await go(time), moveStudios(env, time));
const call = api("/api");
const said = saidBy("/api");
const set = (from: string | null, last_day: string, word = WORD) => said(boss, "PUT", "/ops/ending", { from, last_day, word });
const off = (from: string) => said(boss, "DELETE", "/ops/ending", { from });
const ending = async () => (await call(boss, "GET", "/ops/ending")).body as OpsEnding;
const audited = async () => (await env.DB.prepare("SELECT detail FROM ops_audit WHERE what = 'service.last_day' ORDER BY id").all<{ detail: string }>()).results.map(({ detail }) => detail);
const toPeople = () => post.sent.filter(({ to }) => to !== env.OPS_ROOT_EMAIL);
const subjects = () => toPeople().map(({ to, subject }) => `${to}: ${subject}`).sort();

let n = 0;
async function game() {
  const ann = new Person(`ann-of-the-end-${++n}@scoreroost.test`, false);
  await ann.signIn();
  const ws = (await call(ann, "POST", "/studios", { name: "Night Owl" })).body.id as string;
  const user = (await first<{ id: string }>("SELECT id FROM user WHERE email = ?", ann.email))!.id;
  const actor = { user, workspace: ws, role: "owner" as const };
  const app = (await createApp(env.DB, actor, "Game"))!;
  const make = (kind: string) => {
    const key = `sr_${kind}_${randomBytes(32).toString("base64url")}`;
    return { key, prefix: key.slice(0, 12), hash: createHash("sha256").update(key).digest("hex") };
  };
  const [secret, copy] = [make("sk"), make("ck")];
  await addKey(env.DB, actor, app, { name: "server", prefix: secret.prefix, hash: secret.hash });
  expect(await said(ann, "POST", `/studios/${ws}/copy-keys`, { prefix: copy.prefix, hash: copy.hash })).toEqual([200]);
  const { key: open } = (await addPublicKey(env.DB, actor, app, { name: "website", origins: [] })) as { key: string };
  const v1 = async (method: string, path: string, body?: object) => {
    const res = await worker(`${SITE}/v1${path}`, { method, body: body && JSON.stringify(body), headers: { Authorization: `Bearer ${secret.key}`, "Idempotency-Key": randomBytes(8).toString("hex") } });
    return { status: res.status, body: (await res.json()) as any };
  };
  expect((await v1("POST", "/boards", { boards: [{ key: "best", title: "Best", mode: "best", public: true }] })).status).toBe(200);
  const event = (player = "p_1", more = {}) => v1("POST", "/events", { player, occurred_at: new Date().toISOString(), scores: [{ board: "best", score: 1 }], ...more });
  expect((await event()).status).toBe(200);
  const card = (await v1("POST", "/cards", { player: "p_1", board: "best" })).body.url as string;
  const picture = `pic-of-the-end-${n}`;
  await env.FILES.put(`studios/${ws}/logo/${picture}.png`, "x");
  await run("INSERT INTO picture VALUES (?, ?, NULL, 'logo', 'image/png', 1, 'x', 1, NULL)", picture, ws);
  /** The status of each way to reach the game. */
  const ways = async () => {
    const seen = async (path: string) => (await worker(new URL(path, SITE))).status;
    return {
      event: (await event()).status,
      read: (await v1("GET", "/boards/best/top")).status,
      open: await seen(`/v1/public/${open}/boards/best/top`),
      embed: await seen(`/embed/${open}/best`),
      card: await seen(card),
      picture: await seen(`/picture/${picture}`),
    };
  };
  const copied = async () => {
    const res = await worker(`${SITE}/v1/studio/export`, { headers: { Authorization: `Bearer ${copy.key}` } });
    return [res.status, (await res.text()).includes('"complete"')];
  };
  return { ann, ws, user, actor, app, v1, event, ways, copied, open, card, picture };
}
const all = (status: number) => ({ event: status, read: status, open: status, embed: status, card: status, picture: status });

beforeAll(async () => {
  await boss.signIn();
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  await go(T0);
  await run("UPDATE workspace SET frozen = 1"); // The studios of the test before get no mail in this one.
  for (const table of ["verification", "ops_setting", "ops_audit", "ending_mail"]) await run(`DELETE FROM ${table}`);
  Object.assign(post, { sent: [], fails: () => false });
  Object.assign(env, { MAIL_FROM: "sign-in@scoreroost.test", EMAIL: { send: async (mail: Mail) => (post.fails(mail) ? Promise.reject(new Error("no")) : void post.sent.push(mail)) } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the last day on the desk", () => {
  it("needs the word, 30 days and a fresh sign-in, moves only to a later day, and writes each change down", async () => {
    expect(await ending()).toMatchObject({ last_day: null, over: false, may_delete: false, first: "2027-03-31", word: WORD, mails: { sent: 0, wait: 0 } });
    expect(await set(null, "2027-03-31", "yes")).toEqual([422, "confirm_mismatch"]);
    for (const day of ["2027-03-30", "2100-01-01"]) expect(await set(null, day), day).toEqual([422, "bad_last_day"]);
    for (const day of ["2027-02-30", "soon", ""]) expect((await set(null, day))[0], day).toBe(400);
    // The other way to change a setting does not take it.
    expect((await said(boss, "PATCH", "/ops/settings", { last_day: LAST }))[0]).toBe(400);
    await run("UPDATE session SET createdAt = ?", new Date(T0 - 11 * 60_000).toISOString());
    expect(await set(null, LAST)).toEqual([403, "sign_in_again"]);
    expect(await off(LAST)).toEqual([403, "sign_in_again"]);
    expect(await audited()).toEqual([]);

    await go(T0);
    expect(await set(null, "2027-03-31")).toEqual([200]); // The first day that is allowed.
    expect(await set("2027-03-31", "2027-03-30")).toEqual([422, "bad_last_day"]);
    expect(await set("2027-03-31", LAST)).toEqual([200]);
    expect(await ending()).toMatchObject({ last_day: LAST, over: false, fetch_until: "2027-05-10" });
    expect(await off(LAST)).toEqual([200]);
    expect(await audited()).toEqual(["last_day none to 2027-03-31", `last_day 2027-03-31 to ${LAST}`, `last_day ${LAST} to none`]);
  });

  it("counts one of two presses, and lets no old page change anything", async () => {
    expect((await Promise.all([set(null, LAST), set(null, "2027-05-01")])).sort()).toEqual([[200], [409, "ending_changed"]]);
    expect(await audited()).toHaveLength(1);
    const { last_day } = await ending();
    // The same press twice is one.
    expect(await Promise.all([set(last_day, "2027-06-01"), set(last_day, "2027-06-01")])).toEqual([[200], [200]]);
    expect(await audited()).toHaveLength(2);
    expect(await set(last_day, "2027-05-20")).toEqual([409, "ending_changed"]);
    expect(await off(last_day!)).toEqual([409, "ending_changed"]);
    expect(await Promise.all([off("2027-06-01"), off("2027-06-01")])).toEqual([[200], [200]]);
    expect(await audited()).toHaveLength(3);
  });

  it("can no longer move or be called off once it is over", async () => {
    await set(null, LAST);
    await go(END - 1);
    expect((await ending()).over).toBe(false);
    await go(END);
    expect((await ending()).over).toBe(true);
    expect([await off(LAST), await set(LAST, "2027-05-01")]).toEqual([[410, "service_ended"], [410, "service_ended"]]);
    expect((await ending()).last_day).toBe(LAST);
  });
});

it("takes nobody and nothing new from the start, and a call-off brings all of it back", async () => {
  const { ann, ws, actor, app, ways } = await game();
  const agent = new Agent("Agent of the end");
  await agent.ask(ann);
  expect((await call(ann, "GET", "/apps")).body).not.toHaveProperty("last_day");

  await set(null, LAST);
  const bob = new Person("bob-of-the-end@scoreroost.test", false);
  const add = (email: string) => said(ann, "POST", `/people/${ws}/members`, { email, role: "viewer" });
  expect(await add(bob.email)).toEqual([409, "service_ending"]);
  expect((await bob.signIn({ added: false })).to).toBeUndefined();
  expect(await first("SELECT id FROM user WHERE email = ?", bob.email)).toBe(null);
  expect((await ann.signIn()).to).toBeDefined(); // Who has an account still comes in.
  expect(await add(boss.email)).toEqual([200]); // And can still be added to a studio.
  expect(await said(ann, "POST", "/studios", { name: "Another" })).toEqual([409, "service_ending"]);
  expect(await said(ann, "POST", "/apps", { workspace: ws, name: "New" })).toEqual([409, "service_ending"]);
  expect(await said(ann, "POST", `/apps/${app.id}/test`, { test: true })).toEqual([409, "service_ending"]);
  expect((await agent.use("create_app", { name: "New" })).text).toContain("service_ending");
  expect((await createApp(env.DB, actor, "Game"))!.id).toBe(app.id); // The one that exists still answers.
  expect((await call(ann, "GET", "/apps")).body as Apps).toMatchObject({ last_day: LAST, apps: [{ id: app.id }] });
  expect(await ways()).toEqual(all(200));

  await off(LAST);
  expect(await add(bob.email)).toEqual([200]);
  expect((await bob.signIn({ added: false })).to).toBeDefined();
  expect(await said(ann, "POST", "/apps", { workspace: ws, name: "New" })).toEqual([200]);
  expect(((await createTestApp(env, actor, app)) as App).test_of).toBe(app.id);
  expect((await call(ann, "GET", "/apps")).body).not.toHaveProperty("last_day");
});

it("stops the games at midnight UTC and not before, and keeps every download open", async () => {
  const { ann, ws, v1, app, ways, copied, open, card, picture } = await game();
  await set(null, LAST);
  await go(END - 1000);
  expect(await ways()).toEqual(all(200));
  await go(END);
  expect(await ways()).toEqual(all(410));

  const { body } = await v1("GET", "/boards/best/top");
  expect(body).toMatchObject({ error: "service_ended", message: expect.stringContaining("Do not send the request again") });
  expect(await (await worker(`${SITE}/v1/public/${open}/boards/best/top`)).json()).toMatchObject({ error: "service_ended" });
  for (const path of [`/embed/${open}/best`, `/embed/${open}/+me`, card, `/picture/${picture}`]) {
    const res = await worker(new URL(path, SITE));
    expect([res.status, res.headers.get("Cache-Control")], path).toEqual([410, "no-store"]);
    expect(await res.text(), path).toMatch(/ended/);
  }
  // A wrong key learns nothing more than before.
  expect((await worker(`${SITE}/v1/boards`, { headers: { Authorization: "Bearer sr_sk_wrong" } })).status).toBe(401);

  // For 30 days, and as long as the data is there.
  for (const time of [END, END + 29 * DAY, END + 60 * DAY]) {
    await go(time);
    await run("DELETE FROM verification");
    expect((await ann.signIn()).to).toBeDefined();
    expect(await copied()).toEqual([200, true]);
    for (const path of [`/api/studios/${ws}/export`, `/api/apps/${app.id}/export`]) expect((await ann.open(path)).status, path).toBe(200);
  }
});

it("lets the games go on when the row is no day", async () => {
  const { ways } = await game();
  for (const text of ["", "null", "2027-13-45", "{", "9", "2020"]) {
    await run("INSERT INTO ops_setting (name, value) VALUES ('last_day', ?1) ON CONFLICT DO UPDATE SET value = ?1", text);
    expect(await ways(), text).toEqual(all(200));
    expect((await ending()).may_delete, text).toBe(false);
  }
  expect([endOf(LAST), isOver(LAST, END - 1), isOver(LAST, END), endOf(undefined), isOver(null)]).toEqual([END, false, true, null, false]);
});

describe("the mails about the end", () => {
  /** Ann owns two studios, Cat owns none and is an admin of one without an owner. Dan is an admin beside an owner. */
  const people = async () => {
    const id = `end-${++n}`;
    await madeStudio(`${id}-a`, `${id} ann`);
    await madeStudio(`${id}-b`, `${id} ann`);
    await madeStudio(`${id}-c`, `${id} cat`);
    await madeStudio(`${id}-x`, `${id} dan`);
    await run("UPDATE workspace SET frozen = 1 WHERE id = ?", `${id}-x`); // A stopped one gets no mail.
    await run("UPDATE member SET role = 'admin' WHERE workspace = ?", `${id}-c`);
    await run("INSERT INTO member VALUES (?, ?, 'admin', 1)", `${id}-a`, `${id} dan`);
    const mail = (name: string) => `${id}-${name}@made.test`;
    return { id, ann: mail("ann"), cat: mail("cat") };
  };

  it("go out at the start and 30, 7 and 1 days before, once each, and name every studio of a person", async () => {
    const { id, ann, cat } = await people();
    await set(null, LAST);
    expect(toPeople()).toEqual([]);
    expect((await ending()).mails).toEqual({ sent: 0, wait: 2, a_day: MAILS_A_DAY, held: false });
    const days: [string, number][] = [];
    for (let time = T0; time < END + 40 * DAY; time += DAY) {
      const before = toPeople().length;
      await job(time);
      await moveStudios(env, time); // A second run of the same day.
      if (toPeople().length > before) days.push([dateOf(time), toPeople().length - before]);
    }
    expect(days).toEqual([["2027-03-01", 2], ["2027-03-11", 2], ["2027-04-03", 2], ["2027-04-09", 2]]);
    const [one] = toPeople().filter(({ to }) => to === ann);
    expect(one!.subject).toBe("ScoreRoost ends on 10 April 2027, in 40 days");
    for (const text of [`- "${id}-a"\n`, `- "${id}-b"\n`, "midnight UTC", "until 10 May 2027", "Export the studio"]) expect(one!.text).toContain(text);
    expect(toPeople().filter(({ to }) => to === cat).map(({ subject }) => subject.split(", ")[1])).toEqual(["in 40 days", "in 30 days", "in 7 days", "in 1 day"]);
  });

  it("say it when the day moves and when it is called off, and only to who heard of the end", async () => {
    const { ann, cat } = await people();
    post.fails = ({ to }) => to === cat;
    await set(null, "2027-03-31");
    await job(T0);
    expect(subjects()).toEqual([`${ann}: ScoreRoost ends on 31 March 2027, in 30 days`]); // This is the mail of 30 days too.
    await set("2027-03-31", LAST);
    await job(T0 + DAY);
    expect(toPeople().at(-1)!.subject).toBe(`ScoreRoost ends later: on 10 April 2027`);
    await job(Date.parse("2027-03-11T03:15:00Z"));
    expect(toPeople()).toHaveLength(3); // The warning of 30 days comes again, for the new day.

    post.sent = [];
    post.fails = () => false;
    await off(LAST);
    expect((await ending()).mails).toMatchObject({ wait: 1 });
    await job(T0 + 12 * DAY);
    expect(subjects()).toEqual([`${ann}: ScoreRoost does not end`]);
    expect((await ending()).mails).toMatchObject({ sent: 1, wait: 0 });
    await job(T0 + 13 * DAY);
    expect(toPeople()).toHaveLength(1);
    expect(await first("SELECT count(*) AS n FROM ending_mail")).toEqual({ n: 0 });
  });

  it("are not sent at all when it is called off before the job runs", async () => {
    await people();
    await set(null, LAST);
    await off(LAST);
    await job(T0 + DAY);
    expect(toPeople()).toEqual([]);
  });

  it("are tried again after a failure, and never sent twice by two runs at once", async () => {
    const { ann, cat } = await people();
    post.fails = ({ to }) => to === cat;
    await set(null, LAST);
    await job(T0);
    expect((await ending()).mails).toMatchObject({ sent: 1, wait: 1 });
    post.fails = () => false;
    await go(T0 + DAY);
    await Promise.all([moveStudios(env, T0 + DAY), moveStudios(env, T0 + DAY)]);
    expect(subjects()).toEqual([`${ann}: ScoreRoost ends on 10 April 2027, in 40 days`, `${cat}: ScoreRoost ends on 10 April 2027, in 39 days`]);
    expect((await ending()).mails).toMatchObject({ sent: 2, wait: 0 });
  });

  it("stay below the limit of a day, wait while the job is off, and reach late people after the end", async () => {
    await people();
    await set(null, LAST);
    // One place is left today.
    await run("INSERT INTO verification VALUES ('mails about the end', 'mails about the end', ?, ?, '2026-01-01', '2026-01-01')", String(MAILS_A_DAY - 1), new Date(Date.parse("2027-03-02")).toISOString());
    await job(T0);
    expect(toPeople()).toHaveLength(1);
    expect((await ending()).mails).toMatchObject({ sent: 1, wait: 1 });
    await run("INSERT INTO ops_setting (name, value) VALUES ('studio_moves', 'off')");
    expect(await job(T0 + DAY)).toBe("turned off");
    expect((await ending()).mails).toMatchObject({ wait: 1, held: true });
    await run("DELETE FROM ops_setting WHERE name = 'studio_moves'");
    post.sent = [];
    await job(END + DAY);
    expect(toPeople().map(({ subject }) => subject)).toContain("ScoreRoost has ended");
    const told = toPeople().length;
    await job(END + 2 * DAY);
    expect(toPeople()).toHaveLength(told);
  });
});

describe("after the end", () => {
  it("deletes no studio by itself, and the desk can delete one 30 days later", async () => {
    const { ann, ws } = await game();
    await madeStudio("closing-at-the-end");
    // Its last day comes after the end of the service.
    await run("UPDATE workspace SET state = 'closing', state_until = ? WHERE id = 'closing-at-the-end'", END + 5 * DAY);
    await set(null, LAST);
    for (const time of [END + 6 * DAY, END + 20 * DAY, END + 400 * DAY]) await job(time);
    expect(await first("SELECT state FROM workspace WHERE id = 'closing-at-the-end'")).toEqual({ state: "closing" });
    expect(await first("SELECT count(*) AS n FROM workspace WHERE id = ?", ws)).toEqual({ n: 1 });

    const remove = (name = "Night Owl") => said(boss, "DELETE", `/ops/studios/${ws}`, { name });
    await go(END + 30 * DAY - 1);
    expect([(await ending()).may_delete, (await call(boss, "GET", `/ops/studios/${ws}`)).body.may_end, await remove()]).toEqual([false, false, [422, "studio_not_waiting"]]);
    await go(END + 30 * DAY);
    const before = await ending();
    expect([before.may_delete, (await call(boss, "GET", `/ops/studios/${ws}`)).body.may_end]).toEqual([true, true]);
    expect(await remove("Night")).toEqual([422, "confirm_mismatch"]);
    await run("UPDATE session SET createdAt = ?", new Date(Date.now() - 11 * 60_000).toISOString());
    expect(await remove()).toEqual([403, "sign_in_again"]);
    await go(END + 30 * DAY);
    expect(await remove()).toEqual([200]);
    expect((await ending()).left).toEqual({ studios: before.left.studios - 1, apps: before.left.apps - 1 });
    expect((await call(ann, "GET", "/apps")).body.workspaces).toEqual([]);
  });

  it("keeps the guests that a studio has not fetched, and removes nobody while D1 does not say", async () => {
    const { app, event } = await game();
    await event("guest", { guest: true });
    const at = appObject(env, app);
    const there = async () => (await at.player("guest")) !== null;
    const alarm = () => runInDurableObject(at, (instance) => instance.alarm());
    await set(null, LAST);
    // The guest played on 1 March and goes after 90 days. The service ended after 41.
    // Their age stands still for the 30 days in which the studios fetch their data. Then it goes on.
    await go(END + 75 * DAY);
    await alarm();
    expect(await there()).toBe(true);

    await go(END + 82 * DAY);
    await run("DELETE FROM ops_setting");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const prepare = env.DB.prepare.bind(env.DB);
    const broken = vi.spyOn(env.DB, "prepare").mockImplementation((query) => {
      if (query.includes("ops_setting")) throw new Error("no such day");
      return prepare(query);
    });
    await alarm();
    expect([broken.mock.calls.some(([query]) => query.includes("ops_setting")), await there()]).toEqual([true, true]);
    broken.mockRestore();
    // Without an end, it goes as it always did.
    await alarm();
    expect(await there()).toBe(false);
  });

  it("goes on with the clean-up when the time to fetch is over, also when nobody deletes the studio", async () => {
    const { app, event } = await game();
    await event("guest", { guest: true });
    await set(null, LAST);
    await go(END + 82 * DAY);
    await runInDurableObject(appObject(env, app), (instance) => instance.alarm());
    expect(await appObject(env, app).player("guest")).toBe(null);
  });

  it("removes a player who was due before the end, as always", async () => {
    const { app, event } = await game();
    await event("guest", { guest: true });
    await set(null, "2027-07-01");
    await go(T0 + 95 * DAY);
    await runInDurableObject(appObject(env, app), (instance) => instance.alarm());
    expect(await appObject(env, app).player("guest")).toBe(null);
  });
});

describe("what the pages say", () => {
  it("names the day and UTC on every page, with a way to the download for who may do it", async () => {
    const { Ending } = await Object.values(import.meta.glob<Record<string, any>>("../src/strip.tsx"))[0]!();
    const line = (last_day?: string, studio?: Partial<WorkspaceLine>) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Ending, { last_day, studio })));
    const may = (clear: boolean) => ({ boards: true, manage: true, clear, messages: true, own: false });
    expect(line()).toBe("");
    expect(line("")).toBe("");
    const owner = line(LAST, { id: "s1", name: "Night Owl", may: may(true), frozen: false });
    for (const text of ["10 April 2027", "midnight UTC", "10 May 2027", "/settings#export", "Night Owl"]) expect(owner).toContain(text);
    expect(owner).not.toContain("<button");
    const viewer = line(LAST, { id: "s1", name: "Night Owl", may: may(false), frozen: false });
    expect(viewer).toContain("Its owner or an admin can download this studio.");
    expect(viewer).not.toContain("#export");
    expect(line(LAST)).toContain("10 April 2027"); // A page without a studio.
    expect([endingOf(LAST, END - 1)!.is, endingOf(LAST, END)!.is]).toEqual(["warn", "bad"]);
    expect(endingOf(LAST, END + 29 * DAY)!.says).toContain("until 10 May 2027");
    expect(endingOf(LAST, END + 30 * DAY)!.says).toContain("Download everything now.");
  });

  it("checks the day on the desk as the server does", () => {
    for (const day of ["", "2027-03-31", "2099-12-31"]) expect(wrongLastDay(day, "2027-03-31", null), day).toBeUndefined();
    expect(wrongLastDay("2027-03-30", "2027-03-31", null)).toContain("2027-03-31");
    expect(wrongLastDay("2100-01-01", "2027-03-31", null)).toContain("2099");
    expect(wrongLastDay("2027-02-30", "2027-03-31", null)).toContain("year, month and day");
    expect([wrongLastDay(LAST, "2027-03-31", LAST), wrongLastDay("2027-04-11", "2027-03-31", LAST)]).toEqual([`Choose a day after ${LAST}.`, undefined]);
  });
});

it("shows on the desk how many copy keys work, and gives their notice a count of its own", async () => {
  const { ws, user, copied } = await game();
  const keys = async () => (await call(boss, "GET", `/ops/studios/${ws}`)).body.copy_keys;
  expect(await keys()).toEqual({ live: 1, last_used: null });
  await copied();
  expect(await keys()).toEqual({ live: 1, last_used: expect.any(Number) });
  await run("UPDATE copy_key SET revoked = 1 WHERE workspace = ?", ws);
  expect(await keys()).toEqual({ live: 0, last_used: null });

  await run("DELETE FROM verification");
  post.sent = [];
  for (let i = 0; i < 7; i++) await notify(env, user, "key", { app: "Game" } as never);
  const others = post.sent.length;
  for (let i = 0; i < 7; i++) await notify(env, user, "copy_key", { studio: "Night Owl" });
  for (let i = 0; i < 7; i++) await notify(env, user, "agent_key", { studio: "Night Owl" });
  expect([others, post.sent.length - others]).toEqual([5, 10]);
  expect((await endingNow(env, T0)).last_day).toBe(null);
  expect(await setLastDay(env.DB, null, LAST, T0)).toBe(null);
});
