import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { alert, sendSummary } from "../worker/alerts";
import { DAY, HOUR, MINUTE, dateOf } from "../worker/app-object/day";
import type { AlertKind, AlertRules, Me, OpsAlerts, OpsErrors, OpsMail, OpsOverview, OpsUsageDay } from "../worker/contract";
import { deletePerson } from "../worker/deletion";
import { EVENTS, meaningOf } from "../worker/faults";
import { judge } from "../worker/guard";
import { cleanD1 } from "../worker/jobs";
import { tellLimits } from "../worker/limit-mails";
import { PAGE_NAMES, pageOf } from "../worker/page-names";
import { MOST_ERRORS, hourOf, report } from "../worker/report";
import { watch } from "../worker/watch";
import { Person, SITE, studioOf } from "./agent";
import { turns } from "./wait";

/* Alerts about errors, and what the desk sets for each kind. The mail service is pretended. */

type Mail = { to: string; subject: string; text: string };
const post = { sent: [] as Mail[], fails: false };
const owner = new Person("owner@scoreroost.test");
const ann = new Person("ann@scoreroost.test");
const LOST = "Network connection lost.";

const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const all = async <T>(query: string, ...values: unknown[]) => (await env.DB.prepare(query).bind(...values).all<T>()).results;
const call = async <T>(who: Person, path: string, method = "GET", body?: unknown) => {
  const res = await who.open(`/api${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Origin: SITE, "Content-Type": "application/json" } });
  return { status: res.status, body: (await res.json()) as T & { error?: string } };
};
const desk = <T>(path: string, method = "GET", body?: unknown) => call<T>(owner, `/ops${path}`, method, body);
/** What goes out beside a call. */
const settle = () => turns(80);
let now = 0;
const at = (time: number) => (vi.useFakeTimers({ toFake: ["Date"] }), vi.setSystemTime((now = time)));
const later = (time: number) => at(now + time);
/** Each test has causes of its own, because the isolate remembers what it mailed. */
let place = "";
let count = 0;
const fail = async (message = "it broke", more: Partial<Parameters<typeof report>[0]> = {}) => {
  report({ event: "request_failed", method: "GET", route: place, name: "TypeError", message, ...more });
  await settle();
};
const heard = () => {
  const { sent } = post;
  post.sent = [];
  return sent;
};
const subjects = () => heard().map(({ subject }) => subject);
const rules = async (change: Partial<Omit<AlertRules, "kinds">> & { kinds?: Partial<AlertRules["kinds"]> }) => {
  const { status, body } = await desk<OpsAlerts>("/alerts", "PUT", change);
  expect(status).toBe(200);
  return body;
};
const errors = async () => (await desk<OpsErrors>("/errors")).body.errors;
const solve = async () => desk(`/errors/${(await errors())[0]!.cause}/solve`, "POST", {});
const mute = async (mute: string) => desk<{ muted: number | string | null }>(`/errors/${(await errors())[0]!.cause}/mute`, "POST", { mute });
/** Ten in the morning of a day, so that the hour of the summary is over. */
const TEN = Date.parse(`${dateOf(Date.now())}T10:00:00Z`);
let day = 0;

beforeAll(async () => {
  await owner.signIn();
  await ann.signIn();
  const user = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(ann.email).first<string>("id"))!;
  await run("INSERT INTO app (id, workspace, name, created, jurisdiction) VALUES ('anns-game', ?, 'Owl run', 1, 'eu')", (await studioOf(env.DB, user)).workspace);
});
beforeEach(async () => {
  Object.assign(env, {
    MAIL_FROM: "alerts@scoreroost.test",
    EMAIL: {
      send: async (mail: Mail) => {
        if (post.fails) throw Object.assign(new Error("refused"), { code: "E_INTERNAL_SERVER_ERROR" });
        post.sent.push(mail);
      },
    },
  });
  await run("UPDATE session SET expiresAt = '2099-01-01T00:00:00.000Z'"); // The clock of these tests jumps by weeks.
  for (const table of ["ops_setting", "ops_alert", "ops_audit", "ops_error", "ops_error_hour", "usage_day", "spend_day", "job_run", "verification"]) await run(`DELETE FROM ${table}`);
  await run("UPDATE app SET guard = NULL, created = ?", Date.now() + 90 * DAY);
  Object.assign(post, { sent: [], fails: false });
  place = `/v1/test/${"abcdefghijklmnopqrstuvwxyz"[count % 26]}/${"abcdefghijklmnopqrstuvwxyz"[Math.floor(count++ / 26)]}`;
  vi.spyOn(console, "error").mockImplementation(() => {});
  at(TEN + ++day * MINUTE);
});
afterEach(async () => {
  await settle();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("what an error means", () => {
  it("has words for every event that the code reports, and for no other", () => {
    const files = import.meta.glob<string>("../worker/**/*.ts", { query: "?raw", import: "default", eager: true });
    // A plain line of the log, such as the one for each call of an agent, is no error.
    const used = new Set(Object.values(files).flatMap((text) => [...text.matchAll(/(?<!console\.log\(JSON\.stringify\(\{ )\bevent: "(\w+)"/g)].map(([, event]) => event!)));
    expect([...used].sort()).toEqual(Object.keys(EVENTS).sort());
    expect(used.size).toBeGreaterThan(25);
  });

  it("says it on the desk and in the mail, with the place, the time and the page of the desk", async () => {
    Object.assign(env, { CF_VERSION_METADATA: { id: "version-one", tag: "", timestamp: "" } });
    await fail("it broke", { app: "anns-game" });
    Object.assign(env, { CF_VERSION_METADATA: undefined });
    const [mail] = heard();
    expect(mail!.subject).toBe(`ScoreRoost: TypeError in request_failed GET ${place}`);
    for (const line of [`What it most likely means: ${EVENTS.request_failed!.says}`, `What to do: ${EVENTS.request_failed!.next}`, "App: anns-game", `Last time: ${new Date(now).toISOString()}`, "Version of this copy: version-one", `On the desk: ${SITE}/ops/errors`]) expect(mail!.text).toContain(line);
    expect((await errors())[0]).toMatchObject({ says: EVENTS.request_failed!.says, next: EVENTS.request_failed!.next, short: false, app_name: "Owl run", version: "version-one", again: 0, muted: null });
  });

  it("knows the words of Cloudflare, and says when it knows nothing", () => {
    expect(meaningOf({ place: "request_failed GET /x", message: "Durable Object reset because its code was updated." })).toMatchObject({ short: true, says: expect.stringContaining("new version") });
    expect(meaningOf({ place: "request_failed GET /x", message: "D1_ERROR: no such column: again" }).says).toContain("older than the code");
    expect(meaningOf({ place: "never_seen", message: "x" }).says).toContain("does not know");
    // The third failure of a job in an hour never comes, so a job is not held back.
    const job = meaningOf({ place: "job_failed backup", message: LOST });
    expect([job.short, job.kind]).toEqual([undefined, "jobs"]);
    expect(job.says).toContain("A connection inside Cloudflare");
  });

  it("keeps the line of an app that is gone, without its name", async () => {
    await fail("x", { app: "gone-game" });
    expect((await errors())[0]).toMatchObject({ app: "gone-game", app_name: null });
  });

  it("cleans the text of an address, a key and an IP address in the row, the mail and what waits", async () => {
    await rules({ kinds: { errors: "daily" } });
    await fail("eve@example.com at 203.0.113.9 with sr_sk_abcdefgh");
    await rules({});
    await fail("bob@example.com at 203.0.113.9 with sr_sk_abcdefgh", { name: "Other" });
    const said = JSON.stringify([await all("SELECT * FROM ops_error"), await all("SELECT * FROM ops_alert"), heard()]);
    expect(said).toContain("[email] at [address] with [key]");
    expect(said).not.toMatch(/example\.com|203\.0|abcdefgh/);
  });
});

describe("a short fault of Cloudflare", () => {
  it("is counted, and mailed from the third in an hour", async () => {
    await fail(LOST);
    later(20 * MINUTE);
    await fail(LOST);
    expect(heard()).toEqual([]);
    expect((await errors())[0]).toMatchObject({ times: 2, short: true });
    later(20 * MINUTE);
    await fail(LOST);
    expect(subjects()).toHaveLength(1);
    later(5 * MINUTE);
    await fail(LOST);
    expect(heard()).toEqual([]); // 6 hours of quiet, as for any other.
  });

  it("counts the hour back from each one, and not from the first", async () => {
    await fail(LOST);
    for (const minutes of [50, 20]) {
      later(minutes * MINUTE);
      await fail(LOST);
    }
    expect(heard()).toEqual([]); // 0, 50 and 70.
    later(30 * MINUTE);
    await fail(LOST);
    expect(subjects()).toHaveLength(1); // 50, 70 and 100.
  });

  it("does not count two of yesterday that were not written yet", async () => {
    for (let i = 0; i < 2; i++) await fail(LOST);
    later(DAY);
    for (let i = 0; i < 2; i++) await fail(LOST);
    expect(heard()).toEqual([]);
    await fail(LOST);
    expect(subjects()).toHaveLength(1);
  });

  it("does not wait a minute for the third one", async () => {
    for (let i = 0; i < 5; i++) await fail(LOST);
    expect(subjects()).toHaveLength(1);
    expect((await errors())[0]!.times).toBe(3); // The other two are written with the next one.
  });

  it("is one mail when other isolates saw the first two, also with two at once", async () => {
    await fail(LOST);
    // What two other isolates wrote.
    await run("UPDATE ops_error SET times = 2, before = ?, last = ?", now, now + MINUTE);
    later(2 * MINUTE);
    await Promise.all([fail(LOST), fail(LOST)]);
    expect(subjects()).toHaveLength(1);
  });
});

describe("mails about errors", () => {
  it("are 10 in an hour, the last one says so, and the next hour has new ones", async () => {
    const many = async (from: number, to: number) => {
      for (let i = from; i < to; i++) report({ event: "request_failed", route: place, name: `Error${"abcdefghijklmnop"[i]}`, message: "x" });
      await settle();
      await settle();
    };
    for (let i = 0; i < 12; i++) await many(i, i + 1);
    const sent = heard();
    expect(sent).toHaveLength(10);
    expect(sent.map(({ text }) => text.includes("This is the last mail about errors"))).toEqual([...Array(9).fill(false), true]);
    expect(await errors()).toHaveLength(12);
    // What was left out claimed nothing.
    expect(await all("SELECT * FROM ops_alert")).toHaveLength(10);
    later(HOUR + MINUTE);
    await many(11, 12);
    expect(subjects()).toEqual([`ScoreRoost: Errorl in request_failed ${place}`]);
  });

  it("follow the number and the quiet time of the desk", async () => {
    await rules({ error_mails: 1, quiet_hours: 1 });
    await fail();
    await fail("x", { name: "Other" });
    const [one, ...more] = heard();
    expect(more).toEqual([]);
    expect(one!.text).toContain("because 1 is the most");
    later(HOUR + MINUTE);
    await fail();
    expect(subjects()).toHaveLength(1);
    await rules({ quiet_hours: 24 });
    later(23 * HOUR);
    await fail();
    expect(heard()).toEqual([]);
    later(HOUR + MINUTE);
    await fail();
    expect(subjects()).toHaveLength(1);
  });

  it("do not count alerts of another kind", async () => {
    await rules({ error_mails: 1 });
    await fail();
    await alert("jobs", `job of ${place}`, DAY, "a job", "x");
    await fail("x", { event: "backup_failed" });
    expect(subjects()).toHaveLength(3);
  });

  it("give their place back when they do not go out", async () => {
    await rules({ error_mails: 1 });
    post.fails = true;
    await fail();
    post.fails = false;
    later(2 * MINUTE);
    await fail();
    expect(subjects()).toHaveLength(1);
  });

  it("still go when D1 cannot be written, 10 from one isolate", async () => {
    const down = vi.spyOn(env.DB, "prepare").mockImplementation(() => {
      throw new Error("D1 is down");
    });
    for (let i = 0; i < 12; i++) await fail("x", { name: `Down${"abcdefghijkl"[i]}` });
    down.mockRestore();
    expect(heard()).toHaveLength(10);
  });

  it("never say that a mail to the owner failed", async () => {
    post.fails = true;
    await fail();
    expect((await errors()).map(({ place }) => place)).toContain("mail_failed");
    // Neither cause left a claim, and nothing went round in a circle.
    expect(await all("SELECT * FROM ops_alert")).toEqual([]);
    expect((await errors()).find(({ place }) => place === "mail_failed")!.times).toBe(1);
  });
});

describe("a solved error", () => {
  it("comes back with a new mail at once, marked again", async () => {
    await fail();
    heard();
    await solve();
    later(2 * MINUTE);
    await fail();
    const [mail, ...more] = heard();
    expect(more).toEqual([]);
    expect(mail!.subject).toBe(`ScoreRoost: again, TypeError in request_failed GET ${place}`);
    expect(mail!.text).toContain("It was solved, and came back");
    expect((await errors())[0]).toMatchObject({ again: 1, solved: null });
    later(2 * MINUTE);
    await fail();
    expect(heard()).toEqual([]);
  });

  it("solves itself after 7 days without one, and not sooner", async () => {
    await fail();
    later(7 * DAY - MINUTE);
    await watch(env, now);
    expect((await errors())[0]!.solved).toBeNull();
    later(2 * MINUTE);
    await watch(env, now);
    expect((await errors())[0]!.solved).toBe(now);
  });
});

describe("a muted error", () => {
  it("sends nothing for its time, however often it comes, and the desk counts it", async () => {
    await fail();
    heard();
    expect((await mute("day")).body.muted).toBe(now + DAY);
    for (let i = 0; i < 3; i++) {
      later(7 * HOUR);
      await fail();
    }
    expect(heard()).toEqual([]);
    expect((await errors())[0]).toMatchObject({ times: 4, muted: expect.any(Number) });
    expect((await call<Me>(owner, "/me")).body.desk!.errors).toBe(1);
    later(4 * HOUR);
    await fail();
    expect(subjects()).toHaveLength(1);
    expect((await errors())[0]!.muted).toBeNull();
  });

  it("can be quiet until it is solved, and then it is news again", async () => {
    await fail();
    heard();
    expect((await mute("solved")).body).toEqual({ muted: "solved" });
    later(20 * DAY);
    await fail();
    expect(heard()).toEqual([]);
    expect((await errors())[0]!.muted).toBe("solved");
    await solve();
    later(2 * MINUTE);
    await fail();
    expect(subjects()).toHaveLength(1);
  });

  it("solved by itself: a mute until solved ends, and one for a time goes on", async () => {
    await fail();
    await fail("x", { name: "Other" });
    const [one, two] = (await errors()).map(({ cause }) => cause);
    await desk(`/errors/${one}/mute`, "POST", { mute: "solved" });
    await desk(`/errors/${two}/mute`, "POST", { mute: "month" });
    later(8 * DAY);
    await watch(env, now);
    const found = new Map((await errors()).map(({ cause, muted, solved }) => [cause, [muted, solved]]));
    expect(found.get(one!)).toEqual([null, now]);
    expect(found.get(two!)).toEqual([expect.any(Number), now]);
  });

  it("is in no summary, can be ended, has a line in the audit, and an unknown one is refused", async () => {
    await rules({ kinds: { errors: "daily" } });
    await fail();
    expect((await desk<OpsAlerts>("/alerts")).body.waiting).toBe(1);
    await mute("week");
    expect((await desk<OpsAlerts>("/alerts")).body.waiting).toBe(0);
    expect((await mute("off")).body).toEqual({ muted: null });
    expect(await all("SELECT detail FROM ops_audit WHERE what = 'error.mute' ORDER BY id")).toEqual([{ detail: "mails off for a week" }, { detail: "mails on" }]);
    expect((await mute("year")).status).toBe(400);
    expect((await desk("/errors/nothing/mute", "POST", { mute: "day" })).body.error).toBe("no_error");
    expect(await all("SELECT 1 FROM ops_audit WHERE target = 'nothing'")).toEqual([]);
  });
});

describe("the hours of errors", () => {
  const hours = (list: [ago: number, times: number][]) => env.DB.batch(list.map(([ago, times]) => env.DB.prepare("INSERT INTO ops_error_hour VALUES (?, ?)").bind(hourOf(now - ago * HOUR), times)));

  it("are 48 with this one last, and add up to the days", async () => {
    await fail();
    await hours([[1, 4], [47, 2], [48, 9]]);
    const { body } = await desk<OpsErrors>("/errors");
    expect(body.hours).toHaveLength(48);
    expect([body.hours[0]!.times, body.hours[46]!.times, body.hours[47]]).toEqual([2, 4, { hour: hourOf(now), times: 1 }]);
    expect((await desk<OpsOverview>("/overview?days=2")).body.today.errors).toBe(5);
    expect((await desk<OpsUsageDay>(`/usage/${dateOf(now)}`)).body.errors).toBe(5);
  });

  it("send one alert when the last full hour had far more than usual", async () => {
    const rise = async () => (await watch(env, now), subjects().filter((subject) => subject.includes("far more errors")));
    // Usual is 10 in an hour.
    await hours([...Array.from({ length: 168 }, (_, i): [number, number] => [i + 2, 10]), [1, 49], [0, 5000]]);
    expect(await rise()).toEqual([]);
    expect((await desk<OpsErrors>("/errors")).body).toMatchObject({ usual: 10, high: false });
    await run("UPDATE ops_error_hour SET times = 50 WHERE hour = ?", hourOf(now - HOUR));
    expect((await desk<OpsErrors>("/errors")).body.high).toBe(true);
    expect(await rise()).toEqual(["ScoreRoost: far more errors than usual"]);
    expect(await rise()).toEqual([]);
  });

  it("are no rise when they are few", async () => {
    await hours([[1, 29]]);
    expect((await desk<OpsErrors>("/errors")).body.high).toBe(false);
  });

  it("go after 90 days", async () => {
    await hours([[91 * 24, 1], [89 * 24, 1]]);
    await cleanD1(env.DB, now);
    expect(await all("SELECT hour FROM ops_error_hour")).toEqual([{ hour: hourOf(now - 89 * DAY) }]);
  });
});

describe("the table of errors", () => {
  it("has a limit, and the oldest solved ones go first", async () => {
    await run(
      `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO ops_error (cause, place, name, message, first, last, times, solved) SELECT 'c' || i, 'x', 'Error', 'm', i, i, 1, iif(i IN (300, 400), 1, NULL) FROM n`,
      MOST_ERRORS + 1,
    );
    // It is looked at once in 20 new causes.
    for (let i = 0; i < 20; i++) await fail("x", { name: `New${"abcdefghijklmnopqrst"[i]}` });
    const left = (await all<{ cause: string }>("SELECT cause FROM ops_error")).map(({ cause }) => cause);
    expect(left.length).toBeLessThan(MOST_ERRORS + 20);
    expect(left.length).toBeGreaterThanOrEqual(MOST_ERRORS);
    expect(["c300", "c400"].filter((cause) => left.includes(cause))).toEqual([]);
    expect(left).toContain(`c${MOST_ERRORS + 1}`);
  });
});

describe("the settings for alerts", () => {
  it("start with our defaults, take a change, and go back with an empty one", async () => {
    const { body } = await desk<OpsAlerts>("/alerts");
    expect(body).toEqual({ rules: { kinds: { limits: "now", errors: "now", jobs: "now", apps: "now", people: "now" }, hour: 8, quiet_hours: 6, error_mails: 10 }, defaults: body.rules, alerts: "on", waiting: 0 });
    const changed = await rules({ ...body.rules, kinds: { ...body.rules.kinds, people: "desk" }, hour: 20 });
    expect(changed.rules).toMatchObject({ kinds: { people: "desk", errors: "now" }, hour: 20 });
    expect((await desk<OpsAlerts>("/alerts")).body).toEqual(changed);
    expect((await rules({})).rules).toEqual(body.defaults);
    await rules({}); // Nothing changed, so there is no line.
    expect(await all("SELECT what, detail FROM ops_audit ORDER BY id")).toEqual([{ what: "setting.alert_rules", detail: "people now to desk, hour 8 to 20" }, { what: "setting.alert_rules", detail: "people desk to now, hour 20 to 8" }]);
  });

  it("refuse what is outside, and are for the owner only", async () => {
    for (const wrong of [{ hour: 24 }, { hour: -1 }, { quiet_hours: 2 }, { error_mails: 0 }, { error_mails: 31 }, { kinds: { errors: "weekly" } }, { kinds: { security: "desk" } }, { more: 1 }]) expect((await desk("/alerts", "PUT", wrong)).status, JSON.stringify(wrong)).toBe(400);
    for (const [path, method] of [["/ops/alerts", "GET"], ["/ops/alerts", "PUT"], ["/ops/errors", "GET"], ["/ops/errors/x/mute", "POST"]] as const) {
      expect((await call(ann, path, method, method === "GET" ? undefined : {})).status, path).toBe(404);
      expect((await call(new Person("nobody@scoreroost.test"), path, method, method === "GET" ? undefined : {})).status, path).toBe(401);
    }
  });

  it("are the defaults when the stored text cannot be read", async () => {
    await run("INSERT INTO ops_setting VALUES ('alert_rules', 'not json')");
    await fail();
    expect(subjects()).toHaveLength(1);
  });

  it.each<AlertKind>(["limits", "errors", "jobs", "apps", "people"])("send no mail for %s on the desk only, and go on with the others", async (kind) => {
    await rules({ kinds: { [kind]: "desk" } });
    for (const one of ["limits", "errors", "jobs", "apps", "people"] as const) await alert(one, `${one} ${place}`, DAY, one, "x");
    expect(heard()).toHaveLength(4);
    // Nothing is claimed, so it is news when the mails are turned on.
    await rules({});
    await alert(kind, `${kind} ${place}`, DAY, kind, "x");
    expect(subjects()).toEqual([`ScoreRoost: ${kind}`]);
  });

  it("hide nothing on the desk", async () => {
    await rules({ kinds: { errors: "desk", jobs: "desk" } });
    await fail();
    expect(heard()).toEqual([]);
    expect((await desk<OpsOverview>("/overview")).body.needs.map(({ kind }) => kind)).toContain("error");
  });

  it("ask for no email that works when nothing comes by mail", async () => {
    const asks = async () => (await desk<OpsOverview>("/overview")).body.needs.some(({ kind }) => kind === "alerts");
    expect(await asks()).toBe(true);
    await rules({ kinds: { limits: "desk", errors: "desk", jobs: "desk", apps: "desk", people: "desk" } });
    expect(await asks()).toBe(false);
  });

  it("send nothing while the old switch is off, whatever a kind says", async () => {
    await run("INSERT INTO ops_setting VALUES ('alerts', 'off')");
    await fail();
    await alert("jobs", `off ${place}`, DAY, "x", "x");
    expect([heard(), await all("SELECT * FROM ops_alert"), (await desk<OpsAlerts>("/alerts")).body.alerts]).toEqual([[], [], "off"]);
  });
});

describe("the summary of a day", () => {
  const summary = async (time = now) => (at(time), await sendSummary(env, time), heard());
  /** The next time that it is so many hours and minutes. */
  const next = (hour: number, minutes = 7) => {
    const time = new Date(now).setUTCHours(hour, minutes, 0, 0);
    return time > now ? time : time + DAY;
  };

  it("goes once, at its hour, with everything that waits, the newest words of each cause, and then nothing", async () => {
    await rules({ kinds: { errors: "daily", jobs: "daily" } });
    await fail();
    await alert("jobs", `late ${place}`, DAY, "a job is late", "Job: clean");
    later(7 * HOUR);
    await fail();
    expect(heard()).toEqual([]);
    // It is after 8 already, and what came since waits for tomorrow.
    expect(await summary(now + HOUR)).toEqual([]);
    const [mail, ...more] = await summary(next(8));
    expect(more).toEqual([]);
    expect(mail!.subject).toBe("ScoreRoost: 2 alerts since the last summary");
    expect(mail!.text).toMatch(/ERRORS[\s\S]*How often: 2 since[\s\S]*JOBS AND BACKUPS[\s\S]*a job is late\nJob: clean/);
    expect(mail!.text.match(/How often/g)).toHaveLength(1);
    expect(await summary(now + HOUR)).toEqual([]);
    expect(await summary(next(8))).toEqual([]); // Without news there is none.
  });

  it("is sent by the hourly job, and holds what that run found", async () => {
    await run("INSERT INTO job_run (job, started, ended, ok) VALUES ('watch', ?1, ?1, 1)", now - 30 * HOUR);
    await rules({ kinds: { errors: "daily", jobs: "daily" } });
    await fail();
    at(next(8));
    await watch(env, now);
    const [mail, ...more] = heard();
    expect(more).toEqual([]);
    expect(mail!.text).toContain("the job clean is late");
  });

  it("goes late when the job is late, and once when two run at the same time", async () => {
    await rules({ kinds: { errors: "daily" }, hour: 20 });
    await fail();
    at(next(23, 40));
    await Promise.all([sendSummary(env, now), sendSummary(env, now)]);
    expect(subjects()).toEqual(["ScoreRoost: 1 alert since the last summary"]);
  });

  it("keeps everything when the mail does not go out", async () => {
    await rules({ kinds: { errors: "daily" } });
    await fail();
    post.fails = true;
    expect(await summary(next(8))).toEqual([]);
    post.fails = false;
    expect((await summary(now + HOUR))[0]!.text).toContain(place);
  });

  it("still brings what waited, once, when the kind goes back to mails at once", async () => {
    await rules({ kinds: { errors: "daily" } });
    await fail();
    await fail("x", { name: "Other" });
    await rules({});
    // One comes again after its quiet time, and its mail takes along what waited.
    later(7 * HOUR);
    await fail();
    expect(subjects()).toHaveLength(1);
    const [mail, ...more] = await summary(next(8));
    expect([more, mail!.subject]).toEqual([[], "ScoreRoost: 1 alert since the last summary"]);
    expect(mail!.text).toContain("Other");
    expect(mail!.text).not.toContain("TypeError");
  });

  it("still brings what waited when the mail at once does not go out, or finds no place in its hour", async () => {
    await rules({ kinds: { errors: "daily" } });
    await fail();
    await fail("x", { name: "Other" });
    await rules({ error_mails: 1 });
    later(7 * HOUR);
    post.fails = true;
    await fail();
    post.fails = false;
    await fail("y", { name: "Third" }); // It takes the only place.
    expect(subjects()).toHaveLength(1);
    await fail("x", { name: "Other" });
    expect(heard()).toEqual([]);
    const [mail, ...more] = await summary(next(8));
    expect([more, mail!.subject]).toEqual([[], "ScoreRoost: 2 alerts since the last summary"]);
    for (const name of ["TypeError", "Other"]) expect(mail!.text).toContain(name);
    expect(await summary(next(8))).toEqual([]);
  });

  it("leaves limits that wait to their next mail while they are told at once, so that nobody hears twice", async () => {
    await run("INSERT INTO ops_alert VALUES ('limit reached x', ?1, 'limits', 'It stopped.', ?1)", now - 2 * DAY);
    expect((await desk<OpsAlerts>("/alerts")).body.waiting).toBe(0);
    await Promise.all([tellLimits(env, [], now), sendSummary(env, now)]);
    expect(subjects()).toEqual(["ScoreRoost: limits that were reached before"]);
  });

  it("forgets what waits when the kind has no mail any more, or when all mails are off", async () => {
    await rules({ kinds: { errors: "daily", jobs: "daily" } });
    await fail();
    await alert("jobs", `late ${place}`, DAY, "a job is late", "x");
    expect((await rules({ kinds: { errors: "desk", jobs: "daily" } })).waiting).toBe(1);
    await run("INSERT INTO ops_setting VALUES ('alerts', 'off')");
    expect(await summary(next(8))).toEqual([]);
    expect((await desk<OpsAlerts>("/alerts")).body.waiting).toBe(0);
  });

  it("names 50 and counts the rest", async () => {
    await rules({ kinds: { jobs: "daily" } });
    for (let i = 0; i < 53; i++) await alert("jobs", `${i} ${place}`, DAY, `job number ${i}`, "x");
    const [mail] = await summary(next(8));
    expect(mail!.text.match(/job number/g)).toHaveLength(50);
    expect(mail!.text).toContain("And 3 more.");
    expect((await desk<OpsAlerts>("/alerts")).body.waiting).toBe(0);
  });

  it("has the limits too, and with them on the desk only nothing is claimed", async () => {
    const full = async () => {
      await run("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('limits', ?)", JSON.stringify({ copy: { rows_written: 1000 }, studio_share: 100 }));
      await run("INSERT OR REPLACE INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage) VALUES ('anns-game', ?, 0, 0, 0, 0, '{}', 950, 0)", dateOf(now));
      await judge(env.DB, now);
      await settle();
      await tellLimits(env, [], now);
      return heard().filter(({ to }) => to === owner.email);
    };
    await rules({ kinds: { limits: "desk" } });
    expect(await full()).toEqual([]);
    expect((await desk<OpsOverview>("/overview")).body.needs.map(({ kind }) => kind)).toContain("budget");
    expect(await all("SELECT * FROM ops_alert")).toEqual([]);
    await rules({ kinds: { limits: "daily" } });
    expect(await full()).toEqual([]);
    expect(await full()).toEqual([]);
    const [mail] = await summary(next(8));
    expect(mail!.text).toMatch(/LIMITS[\s\S]*The limit for scores and changes is reached: 950 of 1,000 today\./);
  });
});

describe("the sign for the owner", () => {
  it("counts what is open and says whether email works, to nobody else", async () => {
    const me = async (who: Person) => (await call<Me>(who, "/me")).body;
    expect((await me(owner)).desk).toEqual({ errors: 0, mail: "not_tested" });
    await fail();
    expect((await me(owner)).desk).toEqual({ errors: 1, mail: "works" });
    await solve();
    expect((await me(owner)).desk!.errors).toBe(0);
    Object.assign(env, { MAIL_FROM: "" });
    expect((await me(owner)).desk!.mail).toBe("no_sender");
    expect(await me(ann)).not.toHaveProperty("desk");
    expect((await desk<OpsMail>("/mail")).body.mail.state).toBe("no_sender");
  });
});

describe("a page that breaks", () => {
  const broke = { page: "/app/:app/boards", name: "TypeError", file: "index-B4x_9.js", line: 12, column: 3456 };
  const tell = (body: unknown, who = ann) => call<{ noted: true }>(who, "/broken", "POST", body);

  it("is one error with the pattern of the page, our file and the line, and no person", async () => {
    expect((await tell(broke)).body).toEqual({ noted: true });
    await settle();
    expect((await errors())[0]).toMatchObject({ place: "page_broke /app/:app/boards", name: "TypeError", message: "index-B4x_9.js:12:3456", app: null, says: EVENTS.page_broke!.says });
    expect(JSON.stringify([await all("SELECT * FROM ops_error"), heard()])).not.toContain(ann.email);
  });

  it("takes nothing that could hold an id or a text", async () => {
    for (const wrong of [{ page: "/app/anns-game/boards" }, { name: "Error: eve typed this" }, { name: "eve@example.com" }, { file: "https://x.test/a.js" }, { file: "a.js?x=1" }, { line: -1 }, { line: "1" }, { message: "x" }, { page: undefined }]) expect((await tell({ ...broke, ...wrong })).status, JSON.stringify(wrong)).toBe(400);
    expect((await tell({ ...broke, file: `${"x".repeat(2000)}.js` })).status).toBe(413);
    expect((await tell(broke, new Person("nobody@scoreroost.test"))).status).toBe(401);
    expect((await ann.open("/api/broken", { method: "POST", body: JSON.stringify(broke), headers: { Origin: "https://evil.test", "Content-Type": "application/json" } })).status).toBe(403);
    await settle();
    expect(await errors()).toEqual([]);
  });

  it("has a limit of 10 an hour for each person, which goes with the account", async () => {
    const leaves = new Person("leaves@scoreroost.test");
    await leaves.signIn();
    const user = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(leaves.email).first<string>("id"))!;
    for (let i = 0; i < 10; i++) expect((await tell(broke, leaves)).status).toBe(200);
    expect((await tell(broke, leaves)).body.error).toBe("slow_down");
    expect((await tell(broke)).status).toBe(200);
    expect(await all("SELECT 1 FROM verification WHERE id = ?", `pages that broke ${user}`)).toHaveLength(1);
    await deletePerson(env, user);
    expect(await all("SELECT 1 FROM verification WHERE id = ?", `pages that broke ${user}`)).toEqual([]);
  });

  it("cannot fill the inbox or the table, or keep the owner from hearing of an error of the server", async () => {
    for (let i = 0; i < 10; i++) expect((await tell({ ...broke, page: PAGE_NAMES[i], name: `BuyThis${"abcdefghij"[i]}`, file: `eve${"abcdefghij"[i]}.js` })).status).toBe(200);
    await settle();
    await fail();
    const sent = heard();
    expect(sent.map(({ subject }) => subject.replace(/ \/\S*$/, ""))).toEqual(["ScoreRoost: Error in page_broke", "ScoreRoost: Error in page_broke", "ScoreRoost: TypeError in request_failed GET"]);
    expect(sent[1]!.text).toContain("about pages that broke for up to an hour, because 2 is the most");
    expect(JSON.stringify([sent, await all("SELECT place, name FROM ops_error")])).not.toContain("BuyThis");
  });

  it("is one cause for a page and a kind of error, whatever file it names", async () => {
    await run("DELETE FROM verification");
    for (const file of ["one.js", "two.js", "three.js"]) await tell({ ...broke, page: "/app/account", file });
    await settle();
    expect(await errors()).toHaveLength(1);
  });

  it("goes from a full table before an error of the server does", async () => {
    await run(
      `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO ops_error (cause, place, name, message, first, last, times) SELECT 'c' || i, iif(i > 400, 'page_broke /app', 'x'), 'Error', 'm', i, i, 1 FROM n`,
      MOST_ERRORS,
    );
    for (let i = 0; i < 20; i++) await fail("x", { name: `Late${"abcdefghijklmnopqrst"[i]}` });
    const left = await all<{ place: string }>("SELECT place FROM ops_error WHERE cause GLOB 'c*'");
    expect(left.filter(({ place }) => place === "x")).toHaveLength(400);
    expect(left.length).toBeLessThan(MOST_ERRORS);
  });

  it("knows each page of the app by its pattern", () => {
    expect(["/app", "/app/", "/app/account", "/app/s/+new", "/app/s/x1/people", "/app/x1", "/app/x1/boards/+new", "/app/x1/boards/daily", "/app/x1/rewards/goal/first", "/app/x1/rewards/+simulate", "/app/x1/rewards/goals", "/app/x1/players/segments/rich", "/ops/people/u1", "/nowhere/eve"].map(pageOf)).toEqual(["/app", "/app", "/app/account", "/app/s/+new", "/app/s/:studio/people", "/app/:app", "/app/:app/boards/+new", "/app/:app/boards/:board", "/app/:app/rewards/:kind/:key", "/app/:app/rewards/+simulate", "/app/:app/rewards/:view", "/app/:app/players/segments/:key", "/ops/*", "other"]);
    // Each route of the app is the end of one of our names. A new page fails here until it is on the list. A route that only sends the browser on is no page.
    const [main] = Object.values(import.meta.glob<string>("../src/main.tsx", { query: "?raw", import: "default", eager: true }));
    const routes = [...main!.matchAll(/<Route path="([^"]+)"(?! element=\{<Navigate)/g)].map(([, path]) => path!).filter((path) => path !== "*" && path !== "/kit"); // The page of all controls is in no build.
    expect(routes.length).toBeGreaterThan(25);
    // A page with views has an address for each (src/views.ts).
    const [views] = Object.values(import.meta.glob<{ APP_VIEWS: object; STUDIO_VIEWS: object }>("../src/views.ts", { eager: true }));
    for (const [at, of] of [["/app/x1", views!.APP_VIEWS], ["/app/s/x1", views!.STUDIO_VIEWS]] as const)
      for (const [page, list] of Object.entries(of) as [string, { at: string }[]][]) for (const one of list) expect(pageOf([at, page, one.at].filter(Boolean).join("/")), `${page}/${one.at}`).not.toBe("other");
    for (const route of routes) expect(PAGE_NAMES.some((name) => name === route || name.endsWith(`/${route}`)), route).toBe(true);
  });
});
