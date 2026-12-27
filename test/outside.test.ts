import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, withEnv } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { DAY, Store, dateOf } from "../worker/app-object/store";
import { type Actor, PREFIX, createApp } from "../worker/apps";
import { backUp, backupsOf, fewerBackups, measureStores, restoreApp, thinned } from "../worker/backup";
import { type Rank, judge, near, pace, spend, takeMail } from "../worker/guard";
import { takeOne } from "../worker/limit";
import { sendMail } from "../worker/mail";
import { countJob, meter } from "../worker/meter";
import { settings } from "../worker/settings";
import { cost } from "../site/cost";
import { SITE, Person, madeStudio, secretFor, studioOf, worker } from "./agent";
import { png } from "./picture-files";
import { appNow, room } from "./room";

/* What the copy uses outside the apps: mails, files, the database, and the time that webhooks wait. */

const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const today = () => dateOf(Date.now());
const ago = (days: number) => dateOf(Date.now() - days * DAY);
const copy = async (settings: object) => {
  await run("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('limits', ?)", JSON.stringify(settings));
  await judge(env.DB);
};
const spent = async (what: string, studio = "") => (await env.DB.prepare(`SELECT ${what} AS n FROM spend_day WHERE day = ? AND workspace = ?`).bind(today(), studio).first<number>("n")) ?? 0;
const use = async (what: string, n: number, studio = "") => {
  await run(`INSERT INTO spend_day (day, workspace, ${what}) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET ${what} = excluded.${what}`, today(), studio, n);
  await judge(env.DB);
};
const emptied = async () => {
  for (const bucket of [env.BACKUPS, env.PICTURES]) for (const { key } of (await bucket.list()).objects) await bucket.delete(key);
};

let ann: Person;
let studio: string;
let n = 0;
beforeAll(async () => {
  ann = new Person("ann@outside.example");
  await ann.signIn();
  studio = (await studioOf(env.DB, (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(ann.email).first<string>("id"))!)).workspace;
});
beforeEach(async () => {
  await env.DB.batch(["api_key", "public_key", "app", "picture", "usage_day", "spend_day", "verification"].map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
  await env.DB.batch([env.DB.prepare("DELETE FROM ops_setting"), env.DB.prepare("UPDATE workspace SET own_limits = NULL, limits_json = NULL, guard = NULL, logo = NULL")]);
  await emptied();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  meter.lucky = () => false;
  Object.assign(env, { EMAIL: undefined, MAIL_FROM: undefined });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** An app in a studio of its own. */
async function newApp(id = `outside-${++n}`) {
  await madeStudio(id);
  await run("INSERT INTO app (id, workspace, name, jurisdiction, created) VALUES (?, ?, ?, 'eu', 0)", id, id, `Game ${id}`);
  return id;
}

describe("what is counted", () => {
  it("sees the calls of a module that imports `env`, also after an await, and not those of another request", async () => {
    let counted = 0;
    const mine = { ...env, DB: new Proxy(env.DB, { get: (db, name) => (name === "prepare" ? (query: string) => (counted++, db.prepare(query)) : Reflect.get(db, name)) }) } as Env;
    let late: Promise<unknown>;
    await Promise.all([
      withEnv(mine, async () => {
        await new Promise((done) => setTimeout(done, 5));
        await takeOne("proof of withEnv", 5, 60_000);
        late = new Promise((done) => setTimeout(done, 20)).then(() => takeOne("proof of withEnv", 5, 60_000)); // As work in waitUntil.
      }),
      takeOne("another request", 5, 60_000),
    ]);
    const before = counted;
    expect(before).toBeGreaterThan(0);
    await late!;
    expect(counted).toBe(before * 2);
  });

  it("counts one request of 100 for all of them, with its database use, and a job once", async () => {
    await ann.open("/api/apps");
    expect(await spent("worker_requests")).toBe(0); // Not a counted one.
    meter.lucky = () => true;
    expect((await ann.open("/api/apps")).status).toBe(200);
    await vi.waitFor(async () => expect(await spent("worker_requests")).toBe(100));
    const read = await spent("d1_read");
    expect(read).toBeGreaterThan(0);
    expect(read % 100).toBe(0);
    await run("DELETE FROM spend_day");
    await countJob(env, async (env) => {
      await env.DB.batch([env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES (?, ?)").bind("sign_ups_per_day", "7")]);
      expect(await env.DB.prepare("SELECT value, name FROM ops_setting WHERE value = '7'").first("name")).toBe("sign_ups_per_day");
      expect(await env.DB.prepare("SELECT value FROM ops_setting WHERE name = 'x'").first("value")).toBeNull();
      await expect(env.DB.prepare("SELECT value FROM ops_setting").first("other")).rejects.toThrow("D1_COLUMN_NOTFOUND");
    });
    expect(await spent("worker_requests")).toBe(1);
    expect(await spent("d1_written")).toBeGreaterThan(0);
  });

  it("counts a job that the owner starts by hand once, and never as 100", async () => {
    const owner = new Person("owner@scoreroost.test");
    await owner.signIn();
    await run("DELETE FROM spend_day");
    meter.lucky = () => true;
    const post = (path: string, body?: object) => owner.open(`/api/ops${path}`, { method: "POST", headers: { Origin: SITE, "Content-Type": "application/json", "Sec-Fetch-Mode": "cors" }, body: JSON.stringify(body ?? {}) });
    expect((await post("/jobs/backup/run")).status).toBe(200);
    await vi.waitFor(async () => expect(await spent("worker_requests")).toBe(101)); // The 100 that it stands for, and the job.
    const files = await spent("r2_a");
    expect(files).toBeGreaterThan(0);
    expect(files).toBeLessThan(100);
    await post("/apps/nobody/restore", { date: "2026-12-01" });
    await vi.waitFor(async () => expect(await spent("worker_requests")).toBe(201));
    expect(await spent("r2_a")).toBe(files);
  });

  it("counts a deletion that is refused without a sign-in as a request, as every other one", async () => {
    meter.lucky = () => true;
    for (const [n, path] of ["/account", "/apps/nobody", "/studios/nobody"].entries()) {
      expect((await worker(`${SITE}/api${path}`, { method: "DELETE", headers: { Origin: SITE } })).status).toBe(401);
      await vi.waitFor(async () => expect(await spent("worker_requests"), path).toBe(100 * (n + 1)));
    }
  });

  it("counts a deletion that a person starts once, also when it is the request of 100", async () => {
    const owner = new Person("owner@scoreroost.test");
    const eve = new Person(`eve-${++n}@outside.example`);
    await run("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('sign_ups_per_day', '100')");
    await owner.signIn();
    await eve.signIn();
    const eves = await studioOf(env.DB, (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(eve.email).first<string>("id"))!);
    const drop = (who: Person, path: string, body: object) => who.open(`/api${path}`, { method: "DELETE", headers: { Origin: SITE, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const large = async () => {
      const app = (await createApp(env.DB, eves, `Large ${++n}`))!;
      await run("WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 300) INSERT INTO deleted_player (app, hash, at, received) SELECT ?, 'h' || i, 1, 1 FROM n", app.id);
      return app;
    };
    const measured = async (what: string, call: () => Promise<Response>) => {
      await run("DELETE FROM spend_day");
      meter.lucky = () => true;
      expect([what, (await call()).status]).toEqual([what, 200]);
      meter.lucky = () => false;
      const written = (await env.DB.prepare("SELECT sum(d1_written) AS n FROM spend_day").first<number>("n"))!;
      expect(written, what).toBeGreaterThan(300);
      expect(written, what).toBeLessThan(2000);
    };
    const app = await large();
    await measured("app", () => drop(eve, `/apps/${app.id}`, { name: app.name }));
    await large();
    const name = (await env.DB.prepare("SELECT name FROM workspace WHERE id = ?").bind(eves.workspace).first<string>("name"))!;
    await measured("studio", () => drop(eve, `/studios/${eves.workspace}`, { name }));
    // Two more people, one who goes by themself and one whom the desk deletes, and a studio that waits for the desk.
    for (const [what, how] of [
      ["account", (who: Person) => drop(who, "/account", { email: who.email })],
      ["person", async (who: Person, user: string) => drop(owner, `/ops/people/${user}`, { email: who.email })],
      ["desk", async (_: Person, user: string) => {
        await run("UPDATE workspace SET state = 'closing', state_until = NULL WHERE id = ?", user);
        await run("DELETE FROM member WHERE workspace = ?", user);
        return drop(owner, `/ops/studios/${user}`, { name: (await env.DB.prepare("SELECT name FROM workspace WHERE id = ?").bind(user).first<string>("name"))! });
      }],
    ] as [string, (who: Person, user: string) => Promise<Response>][]) {
      const who = new Person(`gone-${++n}@outside.example`);
      await who.signIn();
      const user = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(who.email).first<string>("id"))!;
      const theirs = (await createApp(env.DB, await studioOf(env.DB, user), "Theirs"))!;
      const workspace = (await env.DB.prepare("SELECT workspace FROM app WHERE id = ?").bind(theirs.id).first<string>("workspace"))!;
      await run("WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 300) INSERT INTO deleted_player (app, hash, at, received) SELECT ?, 'h' || i, 1, 1 FROM n", theirs.id);
      await measured(what, () => how(who, what === "desk" ? workspace : user));
    }
  });

  it("counts a download of a whole app, and not our copy of the night", async () => {
    const id = await newApp();
    const object = appObject(env, { id, jurisdiction: "eu" });
    await object.record({ player: "p", key: "k", at: Date.now(), actions: [{ name: "go", amount: 1 }] }, room(1e9));
    await runInDurableObject(object, ({ store }) => void store.all("WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2500) INSERT INTO event_key SELECT 1, 'k' || i, ? FROM n", Date.now()));
    const use = () => runInDurableObject(object, ({ store }) => store.all<{ requests: number; rows_read: number }>("SELECT requests, rows_read FROM usage_day")[0]!);
    const all = async (noNames: boolean) => {
      for (let from: string | null = null, first = true; first || from !== null; first = false) from = (await object.exportPart(from, noNames)).next;
    };
    vi.spyOn(Store, "lucky").mockReturnValue(true); // Each read is picked, so what is not counted is not a matter of chance.
    const before = await use();
    await all(true);
    expect(await use()).toEqual(before);
    await all(false);
    const after = await use();
    expect(after.rows_read - before.rows_read).toBeGreaterThan(2500);
    expect(after.requests).toBeGreaterThan(before.requests);
  });

  it("makes the marks of the limits once in a while, and not for each request that is counted", async () => {
    const sums = vi.spyOn(env.DB, "batch");
    pace.judge = 10_000;
    try {
      const start = Date.now() + DAY; // Later than each count of the other tests.
      const at = async (after: number) => {
        sums.mockClear();
        await spend(env.DB, new Map([["", { worker_requests: 100 }]]), start + after);
        return sums.mock.calls.length;
      };
      const [first, soon, later] = [await at(0), await at(9000), await at(10_000)];
      expect(soon).toBe(1); // The count itself.
      expect(first).toBeGreaterThan(1);
      expect(later).toBeGreaterThan(1);
    } finally {
      pace.judge = 0;
    }
  });

  it("counts the calls to R2, and a picture for the studio that it belongs to", async () => {
    await countJob(env, async (env) => {
      await env.PICTURES.put(`${studio}/logo/a.png`, "x");
      await env.PICTURES.get(`${studio}/logo/a.png`);
      await env.PICTURES.head("nobody/logo/a.png"); // A studio that is gone.
      await env.BACKUPS.list();
      const upload = await env.BACKUPS.createMultipartUpload("apps/x/parts");
      await upload.complete([await upload.uploadPart(1, "abc")]);
      await env.PICTURES.delete(`${studio}/logo/a.png`);
    });
    expect([await spent("r2_a"), await spent("r2_b"), await spent("r2_b", studio)]).toEqual([5, 1, 1]);
  });

  it("answers also when the use cannot be saved, and an error of the work stays the same error", async () => {
    await run("ALTER TABLE spend_day RENAME TO spend_day_away");
    try {
      meter.lucky = () => true;
      expect((await worker(`${SITE}/api/door`)).status).toBe(200);
      await expect(countJob(env, async () => Promise.reject(new Error("mine")))).rejects.toThrow("mine");
    } finally {
      await run("ALTER TABLE spend_day_away RENAME TO spend_day");
    }
  });
});

describe("mails", () => {
  const taken = async (rank: Rank) => takeMail(env.DB, rank);
  /** The last day of a month has no day to save for, and may use three even days: 300. Strangers have 70 percent of one. */
  const lastDay = async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2042-01-31T12:00:00Z") });
    await copy({ copy: { mails: 3100 } });
  };

  it("stop for strangers at 70 percent, and for the rest at 90", async () => {
    await lastDay();
    await use("mails", 69);
    expect([await taken("last"), await taken("last"), await taken("usual")]).toEqual([true, false, true]);
    await use("mails", 269);
    expect([await taken("usual"), await taken("usual")]).toEqual([true, false]);
    expect(await spent("mails")).toBe(270);
  });

  it("gives the last place to one of two at once", async () => {
    await lastDay();
    await use("mails", 269);
    expect((await Promise.all([taken("usual"), taken("usual"), taken("usual")])).filter(Boolean)).toHaveLength(1);
  });

  it("always goes to the owner of the copy, and takes nothing from the others", async () => {
    await lastDay();
    const send = vi.fn(async (_: { to: string }) => ({ messageId: "1" }));
    Object.assign(env, { EMAIL: { send }, MAIL_FROM: "from@outside.example" });
    const mail = (to: string) => sendMail(env, { to, subject: "s", text: "t" });
    for (let i = 0; i < 5; i++) expect(await mail(env.OPS_ROOT_EMAIL)).toBe(true);
    expect(await spent("mails")).toBe(0);
    await use("mails", 270);
    expect([await mail(env.OPS_ROOT_EMAIL), await mail("bob@outside.example")]).toEqual([true, false]);
    expect(await spent("mails")).toBe(270);
  });

  it("goes to the owner of the copy also when nothing can be counted, and to nobody else then", async () => {
    const send = vi.fn(async (_: { to: string }) => ({ messageId: "1" }));
    Object.assign(env, { EMAIL: { send }, MAIL_FROM: "from@outside.example" });
    const owner = env.OPS_ROOT_EMAIL;
    Object.assign(env, { OPS_ROOT_EMAIL: "Root@outside.example" });
    await run("ALTER TABLE spend_day RENAME TO spend_day_away");
    try {
      expect(await sendMail(env, { to: "root@outside.example", subject: "s", text: "t" })).toBe(true);
      expect(await sendMail(env, { to: "bob@outside.example", subject: "s", text: "t" })).toBe(false);
    } finally {
      await run("ALTER TABLE spend_day_away RENAME TO spend_day");
      Object.assign(env, { OPS_ROOT_EMAIL: owner });
    }
    expect(send.mock.calls.filter(([mail]) => (mail as { subject?: string }).subject === "s").map(([{ to }]) => to)).toEqual(["root@outside.example"]); // The full limit of the test before has a mail of its own.;
  });
});

describe("pictures", () => {
  const upload = (person = ann) => person.open(`/api/studios/${studio}/logo`, { method: "POST", headers: { Origin: SITE, "Sec-Fetch-Site": "same-origin" }, body: png() as BodyInit });

  it("are refused when the files are at their limit, and go on when there is room", async () => {
    await copy({ copy: { r2_stored: 1000 } });
    await env.BACKUPS.put("database/x", "x".repeat(890));
    await measureStores(env, Date.now());
    expect((await upload()).status).toBe(200);
    await env.BACKUPS.put("database/x", "x".repeat(900));
    await measureStores(env, Date.now());
    const res = await upload();
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "over_budget", product: "r2_stored", level: "copy" });
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    await env.BACKUPS.delete("database/x");
    await measureStores(env, Date.now());
    expect((await upload()).status).toBe(200);
  });

  it("keep yesterday's stop for what is stored, and not the one for calls", async () => {
    await copy({ copy: { r2_stored: 10, r2_a: 10 } });
    await env.BACKUPS.put("database/x", "x".repeat(20));
    await measureStores(env, Date.now());
    await use("r2_a", 10);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + DAY });
    expect(await (await upload()).json()).toMatchObject({ product: "r2_stored" });
  });

  it("of one studio give way to the default when its reads are used up, and those of another go on", async () => {
    const { logo } = await (await upload()).json<{ logo: string }>();
    expect((await worker(`${SITE}${logo}`)).status).toBe(200);
    await run("UPDATE workspace SET own_limits = ? WHERE id = ?", JSON.stringify({ r2_b: { n: 100, per: "day" } }), studio);
    await use("r2_b", 70, studio);
    expect((await worker(`${SITE}${logo}`)).status).toBe(404);
    await use("r2_b", 70, await newApp());
    await use("r2_b", 0, studio);
    expect((await worker(`${SITE}${logo}`)).status).toBe(200);
  });
});

describe("the database of the copy", () => {
  it("takes no change when its writes are used up, and scores, reads and what takes away go on", async () => {
    const actor: Actor = { user: `owner of ${studio}`, workspace: studio, role: "owner" };
    const app = (await createApp(env.DB, actor, "Game"))!;
    const key = await secretFor(actor, app);
    const v1 = (path: string, body: object) => worker(`${SITE}/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": randomBytes(8).toString("hex") }, body: JSON.stringify(body) });
    await v1("/boards", { boards: [{ key: "b", title: "B", mode: "best" }] });
    const make = () => ann.post("/api/apps", { name: `Game ${++n}`, workspace: studio });
    expect((await make()).status).toBeLessThan(300);

    await copy({ copy: { d1_written: 1000 } });
    await use("d1_written", 900);
    const res = await make();
    expect([res.status, await res.json()]).toMatchObject([429, { error: "over_budget", product: "d1_written", level: "copy" }]);
    expect((await v1("/events", { player: "p", occurred_at: new Date().toISOString(), scores: [{ board: "b", score: 1 }] })).status).toBe(200);
    expect((await ann.open("/api/apps")).status).toBe(200);
    expect((await ann.post(`/api/studios/${studio}/limits`, {})).status).not.toBe(429);
    expect((await ann.post(`/api/apps/${app.id}/keys/revoke`, { prefix: key.slice(0, PREFIX) })).status).not.toBe(429);
    for (const [path, more] of [["find", {}], ["copy", {}], ["hidden", { from: "everyone" }], ["restricted", { on: true }], ["end-secrets", {}], ["delete", {}]] as const) expect([path, (await ann.post(`/api/apps/${app.id}/players/${path}`, { player: "p", ...more })).status]).toEqual([path, 200]);
  });

  it("gives no copy of a studio when its reads are used up", async () => {
    const load = () => ann.open(`/api/studios/${studio}/export`);
    expect((await load()).status).toBe(200);
    await copy({ copy: { d1_read: 1000 } });
    await use("d1_read", 900);
    expect((await load()).status).toBe(429);
  });

  it("shows its size to the desk only", async () => {
    await env.BACKUPS.put("database/x", "x".repeat(100));
    await measureStores(env, Date.now());
    const { value } = (await env.DB.prepare("SELECT value FROM ops_setting WHERE name = 'stores'").first<{ value: string }>())!;
    expect(JSON.parse(value)).toEqual({ r2_stored: 100, d1_stored: expect.any(Number) });
    expect(JSON.parse(value).d1_stored).toBeGreaterThan(0);
    expect(JSON.stringify(await settings(env.DB))).not.toContain("r2_stored");
    await copy({ copy: { r2_stored: 100 } });
    expect(JSON.stringify(await near(env.DB))).toContain("r2_stored");
    expect(await (await ann.open(`/api/studios/${studio}/limits`)).text()).not.toContain("_stored\":100");
  });
});

describe("an app's own alarm", () => {
  it("comes back with the copy of the night when it was lost", async () => {
    const id = await newApp();
    const object = appObject(env, { id, jurisdiction: "eu" });
    await object.saveBoards([{ key: "b", title: "B", mode: "best" }] as never, false, (await appNow(id)).room);
    await object.record({ player: "p", key: "k", at: Date.now(), scores: [{ board: "b", score: 1 }] } as never, (await appNow(id)).room);
    await runInDurableObject(object, (_, state) => state.storage.deleteAlarm());
    await object.exportPart(null); // An export of the owner changes nothing.
    expect(await runInDurableObject(object, (_, state) => state.storage.getAlarm())).toBeNull();
    await backUp(env, Date.now());
    expect(await runInDurableObject(object, (_, state) => state.storage.getAlarm())).toBeGreaterThan(Date.now());
  });
});

describe("backups when the files are at their limit", () => {
  const dates = async (id: string) => (await backupsOf(env, id)).map(({ date }) => date);
  const days = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ago(from + i));
  /** Copies of `size` bytes from yesterday on. An app without a change gets no new one, so the sizes stay as they are here. */
  const holds = async (id: string, count: number, size: number) => {
    for (const day of days(1, count)) await env.BACKUPS.put(`apps/${id}/${day}.jsonl`, "x".repeat(size));
    return id;
  };
  const total = async () => (await env.BACKUPS.list()).objects.reduce((sum, { size }) => sum + size, 0);
  /** The database copy of today is there, so that a night writes nothing that a test did not ask for. */
  const DB_COPY = 10;
  beforeEach(() => env.BACKUPS.put(`database/${today()}.json`, "d".repeat(DB_COPY)));
  /** A change in the app, so that this night copies it. */
  const changed = (id: string) => run("INSERT INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage) VALUES (?, ?, 1, 1, 0, 0, '{}', 0, 0)", id, today());

  it("deletes nothing below the limit", async () => {
    const id = await holds(await newApp(), 20, 1000);
    await changed(id);
    await copy({ copy: { r2_stored: 50_000 } });
    expect(await backUp(env, Date.now())).toBe("1 copied, 0 failed");
    expect(await dates(id)).toEqual(days(0, 20));
    expect(await fewerBackups(env.DB)).toEqual({ fewer: {}, none: [] });
  });

  it("takes the oldest of the largest app, until there is room, and none of a small app of another studio", async () => {
    const [large, small] = [await holds(await newApp(), 20, 1000), await holds(await newApp(), 20, 100)];
    await changed(small);
    await copy({ copy: { r2_stored: 20_000 } });
    expect(await backUp(env, Date.now())).toBe("1 copied, 0 failed, 1 with fewer backups");
    expect(await dates(small)).toEqual(days(0, 20));
    const left = await dates(large);
    expect(left).toEqual(days(1, left.length));
    expect(left.length).toBeGreaterThanOrEqual(7);
    expect(await total()).toBeLessThan(20_000);
    expect((await total()) + 1000).toBeGreaterThanOrEqual(20_000); // One more would have been one too many.
    expect((await fewerBackups(env.DB)).fewer).toEqual({ [large]: today() });
  });

  it.each([[{}, 7], [{ backups: 1 }, 1], [{ backups: 12 }, 12], [{ backups: 30 }, 21], [{ backups: null }, 21]])("keeps the newest of every app: %j", async (settings, keep) => {
    const ids = [await holds(await newApp(), 20, 1000), await holds(await newApp(), 20, 500)];
    for (const id of ids) await changed(id);
    await copy({ ...settings, copy: { r2_stored: 100 } });
    await backUp(env, Date.now());
    for (const id of ids) {
      const left = await dates(id);
      // No room at all: an app that holds more than its part gets no new copy, and keeps what it has.
      const newest = left[0] === today() ? 0 : 1;
      expect(left).toEqual(days(newest, newest + Math.min(keep, left.length) - 1));
      expect(left.length).toBeGreaterThanOrEqual(Math.min(keep, 20));
    }
  });

  it("gives the largest apps no new copy when no room can be made, all others get theirs, and one mail goes out", async () => {
    const send = vi.fn(async (_: { text: string }) => ({ messageId: "1" }));
    const owner = env.OPS_ROOT_EMAIL;
    Object.assign(env, { EMAIL: { send }, MAIL_FROM: "from@outside.example", OPS_ROOT_EMAIL: "root@outside.example" });
    try {
      const [large, small, fresh] = [await holds(await newApp(), 7, 5000), await holds(await newApp(), 7, 10), await newApp()];
      for (const id of [large, small, fresh]) await changed(id);
      await copy({ copy: { r2_stored: 20_000 } });
      expect(await backUp(env, Date.now())).toContain("2 copied, 0 failed, 1 without room");
      expect(await dates(large)).toEqual(days(1, 7));
      expect((await dates(small))[0]).toBe(today());
      expect(await dates(fresh)).toEqual([today()]);
      expect((await fewerBackups(env.DB)).none).toEqual([large]);
      const about = () => send.mock.calls.filter(([{ text }]) => text.includes(large));
      expect(about()).toHaveLength(1);
      await backUp(env, Date.now());
      expect(about()).toHaveLength(1);
    } finally {
      Object.assign(env, { OPS_ROOT_EMAIL: owner });
    }
  });

  it("stops no new copy of a studio because of another one with many pictures or many empty apps", async () => {
    const victim = await holds(await newApp(), 7, 1000);
    const other = await newApp();
    const app = async (studio: string) => {
      const id = `${studio}-${++n}`;
      await run("INSERT INTO app (id, workspace, name, jurisdiction, created) VALUES (?1, ?2, ?1, 'eu', 0)", id, studio);
      return id;
    };
    for (let i = 0; i < 9; i++) await app(other);
    await run("INSERT INTO picture (id, workspace, app, kind, type, bytes, made_by, created) VALUES ('full', ?1, NULL, 'logo', 'image/png', 94000, '', 0)", other);
    await changed(victim);
    await copy({ copy: { r2_stored: 100_000 } });
    expect(await backUp(env, Date.now())).not.toContain("without room");
    expect(await dates(victim)).toEqual(days(0, 6)); // The new one, and the newest 7 in all.
    // In the studio that is above its part, the large app waits and the empty ones do not.
    const large = await holds(await app(other), 8, 6000);
    await changed(large);
    await env.BACKUPS.delete(`apps/${victim}/${today()}.jsonl`);
    await backUp(env, Date.now());
    expect((await fewerBackups(env.DB)).none).toEqual([large]);
    expect((await dates(victim))[0]).toBe(today());
  });

  it("never takes a copy of the database, one from before a restore, one of an app that is restored or half loaded, or a picture", async () => {
    const [large, restoring, half, suspended] = [await holds(await newApp(), 20, 1000), await holds(await newApp(), 20, 3000), await holds(await newApp(), 20, 3000), await holds(await newApp(), 20, 3000)];
    await run("UPDATE app SET status = 'restoring' WHERE id = ?", restoring);
    await run("UPDATE app SET status = 'suspended' WHERE id = ?", suspended);
    const before = `before-restore-${ago(9)}T10-00-00-000Z`;
    await env.BACKUPS.put(`apps/${half}/${before}.unfinished`, "[]");
    await env.BACKUPS.put(`apps/${half}/${before}.jsonl`, "x");
    await env.BACKUPS.put(`apps/${large}/${before}.jsonl`, "x".repeat(9000));
    for (const day of days(1, 20)) await env.BACKUPS.put(`database/${day}.json`, "d".repeat(9000));
    await env.PICTURES.put("studio/logo/a.png", "x");
    await copy({ copy: { r2_stored: 100 } });
    await changed(large);
    await run("DELETE FROM usage_day WHERE app = ?", large);
    await env.BACKUPS.delete(`database/${today()}.json`); // This night writes it, which looks for room.
    await backUp(env, Date.now());
    expect(await dates(large)).toEqual([...days(1, 7), before]);
    for (const id of [restoring, suspended]) expect(await dates(id)).toEqual(days(1, 20));
    expect(await dates(half)).toEqual([...days(1, 20), before]);
    expect((await env.BACKUPS.list({ prefix: "database/" })).objects).toHaveLength(21);
    expect((await env.PICTURES.list()).objects).toHaveLength(1);
  });

  it("keeps the newest with two runs at once, and with a list that comes in pages", async () => {
    const ids = [await holds(await newApp(), 20, 1000), await holds(await newApp(), 20, 900)];
    await env.BACKUPS.delete(`database/${today()}.json`);
    await copy({ copy: { r2_stored: 100 } });
    const real = env.BACKUPS;
    const paged = { ...env, BACKUPS: new Proxy(real, { get: (to, name) => {
      const own = Reflect.get(to, name, to) as unknown;
      return name === "list" ? (options: R2ListOptions) => to.list({ ...options, limit: 3 }) : typeof own === "function" ? own.bind(to) : own;
    } }) } as Env;
    await Promise.all([backUp(paged, Date.now()), backUp(paged, Date.now())]);
    for (const id of ids) expect(await dates(id)).toEqual(days(1, 7));
  });

  it("lists the storage twice at most in one run, however many copies go, and asks each time which apps are live", async () => {
    const ids = [await holds(await newApp(), 9, 1000), await holds(await newApp(), 9, 1000), await holds(await newApp(), 9, 1000)];
    const later = await holds(await newApp(), 20, 5000);
    for (const id of ids) {
      await appObject(env, { id, jurisdiction: "eu" }).saveBoards([{ key: "b", title: "B".repeat(1200), mode: "best" }] as never, false, (await appNow(id)).room);
      await changed(id);
    }
    const pictures = (await env.DB.prepare("SELECT ifnull(sum(bytes), 0) AS n FROM picture").first<number>("n"))!;
    // The largest app loses 8, and then one byte is free. So each copy of this night needs room again.
    await copy({ copy: { r2_stored: (await total()) + pictures - 40_000 + 1 } });
    const real = env.BACKUPS;
    let lists = 0;
    const counted = { ...env, BACKUPS: new Proxy(real, { get: (to, name) => {
      const own = Reflect.get(to, name, to) as unknown;
      if (name === "list") return (options: R2ListOptions) => (lists++, to.list(options));
      if (name === "put") return async (...given: Parameters<R2Bucket["put"]>) => {
        // A restore begins in the middle of the night.
        if (given[0].startsWith("apps/")) await run("UPDATE app SET status = 'restoring' WHERE id = ?", later);
        return to.put(...given);
      };
      return typeof own === "function" ? own.bind(to) : own;
    } }) } as Env;
    await backUp(counted, Date.now());
    expect(lists).toBeLessThanOrEqual(2);
    expect(await dates(later)).toEqual(days(1, 12));
    expect((await Promise.all(ids.map(dates))).flat()).toHaveLength(24); // 27 and 3 new ones, each larger than one old copy, so 2 went for each.
    // The size on the desk is the true one, without another look.
    expect(await env.DB.prepare("SELECT value ->> '$.r2_stored' AS n FROM ops_setting WHERE name = 'stores'").first<number>("n")).toBe((await total()) + pictures);
  });

  it("looks at no file while there is room", () => {
    let looks = 0;
    const files = days(1, 20).map((day) => ({ size: 1, get key() { return looks++, `apps/a/${day}.jsonl`; } }));
    expect(thinned(files, 0, { limit: 1000, keep: 7, apps: new Set(["a"]) })).toEqual({ go: [], left: 20 });
    expect(looks).toBe(0);
  });

  it.each([undefined, NaN, -1, "7"])("deletes nothing when a size is %s", async (size) => {
    const id = await holds(await newApp(), 20, 1000);
    await env.BACKUPS.delete(`database/${today()}.json`);
    await copy({ copy: { r2_stored: 100 } });
    const real = env.BACKUPS;
    const broken = { ...env, BACKUPS: new Proxy(real, { get: (to, name) => {
      const own = Reflect.get(to, name, to) as unknown;
      if (name !== "list") return typeof own === "function" ? own.bind(to) : own;
      return async (options: R2ListOptions) => {
        const page = await to.list(options);
        return { ...page, objects: page.objects.map((file, i) => (i === 3 ? { key: file.key, size } : file)) };
      };
    } }) } as Env;
    await expect(backUp(broken, Date.now())).rejects.toThrow("1 failed");
    expect(await dates(id)).toEqual(days(1, 20));
  });

  it("deletes nothing when the limit is off or cannot be read", async () => {
    const id = await holds(await newApp(), 20, 1000);
    for (const text of ['{"copy":{"r2_stored":null}}', "broken", '{"copy":{"r2_stored":"many"}}']) {
      await env.BACKUPS.delete(`database/${today()}.json`);
      await run("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('limits', ?)", text);
      await backUp(env, Date.now());
      expect(await dates(id), text).toEqual(days(1, 20));
    }
  });

  it("does not empty an app for a copy that went away while the restore began", async () => {
    const id = await newApp();
    const object = appObject(env, { id, jurisdiction: "eu" });
    await object.saveBoards([{ key: "b", title: "B", mode: "best" }] as never, false, (await appNow(id)).room);
    await backUp(env, Date.now());
    const app = await appNow(id);
    const key = `apps/${id}/${today()}.jsonl`;
    const real = env.BACKUPS;
    const racing = { ...env, BACKUPS: new Proxy(real, { get: (to, name) => {
      const own = Reflect.get(to, name, to) as unknown;
      if (name === "put") return async (...given: Parameters<R2Bucket["put"]>) => (await to.delete(key), to.put(...given));
      return typeof own === "function" ? own.bind(to) : own;
    } }) } as Env;
    await expect(restoreApp(racing, app, today())).rejects.toThrow("Nothing was changed");
    expect((await appNow(id)).status).toBe("live");
    expect(await runInDurableObject(object, ({ store }) => store.all("SELECT key FROM board"))).toHaveLength(1);
    expect(await dates(id)).toEqual([]);
  });

  it("goes by the bytes that an app holds, the same in every run", () => {
    const files = ["b", "a"].flatMap((app) => days(1, 9).map((day) => ({ key: `apps/${app}/${day}.jsonl`, size: 10 })));
    const { go, left } = thinned(files, 0, { limit: 160, keep: 7, apps: new Set(["a", "b"]) });
    expect(go).toEqual([`apps/a/${ago(9)}.jsonl`, `apps/b/${ago(9)}.jsonl`, `apps/a/${ago(8)}.jsonl`]);
    expect(left).toBe(150);
    expect(thinned(files, 0, { limit: 1, keep: 7, apps: new Set(["a"]) }).go).toHaveLength(2);
  });
});

it("the page about the bill says what no limit of ours stops, and promises no amount", () => {
  const page = renderToStaticMarkup(cost.body);
  for (const words of ["A refused request still costs a request", "It stops every Worker in the account", "A flood can trigger it", "share the free amounts", "On the Free plan", "It isn&#x27;t an exact maximum"]) expect(page).toContain(words);
  expect(page).not.toMatch(/surprise|at most \$|runs free/i);
});

describe("an app that nobody plays", () => {
  /** Far ahead, or the real alarm would run in the middle of it. */
  const NOON = Date.parse("2043-03-01T12:00:00Z");
  const NIGHT = 15.5 * 3_600_000; // From noon to 03:30.
  const lines = (id: string) => env.DB.prepare("SELECT day, events, requests, rows_written AS rows FROM usage_day WHERE app = ? ORDER BY day").bind(id).all<{ day: string; events: number; requests: number; rows: number }>().then(({ results }) => results);

  it("is copied once a week and not each night, with its real alarm, and the night after any change", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOON });
    const id = await newApp();
    const app = { id, jurisdiction: "eu" as const };
    const object = appObject(env, app);
    for (let i = 0; i < 20; i++) await object.record({ player: `p${i}`, key: `k${i}`, at: Date.now(), actions: [{ name: "go", amount: 1 }] }, room(1e9));
    let day = 0;
    /** The alarm at noon, and then the night. Says whether the night wrote a copy. */
    const next = async () => {
      vi.setSystemTime(NOON + day * DAY + 60_000);
      expect(await runDurableObjectAlarm(object)).toBe(true);
      vi.setSystemTime(NOON + day++ * DAY + NIGHT);
      expect(await backUp(env, Date.now())).toMatch(/ 0 failed/);
      return (await backupsOf(env, id)).some(({ date }) => date === today());
    };
    const nights: boolean[] = [];
    // The keys and the log of the events go in this time, which is a change.
    while (day < 50) nights.push(await next());
    const idle = (await lines(id)).slice(-14);
    expect(idle.map(({ events, requests }) => [events, requests])).toEqual(Array(14).fill([0, 0]));
    // Should the daily wake write more one day, `USED` in worker/backup.ts has to follow, or every app is copied each night.
    expect(Math.max(...idle.map(({ rows }) => rows))).toBe(4);
    expect(nights[0]).toBe(true);
    expect(nights.slice(-14).filter(Boolean)).toHaveLength(2);
    for (let from = 0; from + 7 <= nights.length; from++) expect(nights.slice(from, from + 7), `week from ${from}`).toContain(true); // Never without a fresh one.

    // A change without an event, and a restore, count as use.
    while (await next());
    await object.hide("p1", "everyone", room(1e9));
    expect([await next(), await next()]).toEqual([true, false]);
    await object.removeEntry("p2", "none", "all");
    await object.countKey(today(), "sr_sk_AAAAAA", "reads", 1);
    expect([await next(), await next()]).toEqual([true, false]);
    vi.setSystemTime(NOON + day * DAY - 3_600_000);
    await restoreApp(env, app, (await backupsOf(env, id))[0]!.date);
    expect([await next(), await next()]).toEqual([true, false]);
  }, 60_000);

  it("is copied in the night after a change of its setup right before midnight, also without players", async () => {
    const start = Date.parse("2043-03-04T00:00:00Z");
    vi.useFakeTimers({ toFake: ["Date"], now: start - 12 * 3_600_000 });
    const id = await newApp();
    const object = appObject(env, { id, jurisdiction: "eu" });
    const setUp = (title: string) => object.saveBoards([{ key: "main", title, mode: "best" }] as never, false, room(1e9));
    await setUp("Main");
    const copied = async () => (await backUp(env, Date.now()), (await backupsOf(env, id)).some(({ date }) => date === today()));
    vi.setSystemTime(start + 3.5 * 3_600_000);
    expect(await copied()).toBe(true);
    vi.setSystemTime(start + DAY - 300_000);
    await setUp("New title");
    vi.setSystemTime(start + DAY + 3_300_000);
    await runDurableObjectAlarm(object);
    vi.setSystemTime(start + DAY + 3.5 * 3_600_000);
    expect(await copied()).toBe(true);
    expect((await lines(id)).find(({ day }) => day === "2043-03-04")!.requests).toBe(1);
  });
});
