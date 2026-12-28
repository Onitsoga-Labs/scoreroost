import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DAY, HOUR, dateOf } from "../worker/app-object/day";
import { testMail } from "../worker/alert-mail";
import { deletePerson } from "../worker/deletion";
import type { OpsLimits, OpsMail, OpsOverview, OpsSettings, TestMail } from "../worker/contract";
import { type Product } from "../worker/guard-words";
import { judge, reserveNeurons, saveStores, takeMail } from "../worker/guard";
import { tellLimits, tellStops } from "../worker/limit-mails";
import { canMail, deliver, notify, sendAlert, sendMail } from "../worker/mail";
import { ownerMark, learn, sendersOf, whyOf } from "../worker/mail-state";
import { alert } from "../worker/alerts";
import { settings } from "../worker/settings";
import { watch } from "../worker/watch";
import { LIST } from "../worker/website";
import { Person, SITE, studioOf, worker } from "./agent";
import { turns } from "./wait";

/* The mails about limits, the test mail with its code, and whether email works. The mail service is pretended. */

type Mail = { from: { email: string }; to: string; subject: string; text: string };
const post = { sent: [] as Mail[], fails: (_: Mail): string | undefined => undefined };
const owner = new Person("owner@scoreroost.test");
const ann = new Person("ann@scoreroost.test");
const OTHER = "alerts@example.com";

const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const row = (name: string) => env.DB.prepare("SELECT value FROM ops_setting WHERE name = ?").bind(name).first<string>("value");
const desk = async <T>(path: string, method = "GET", body?: unknown) => {
  const res = await owner.open(`/api/ops${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Origin: SITE, "Content-Type": "application/json" } });
  return { status: res.status, body: (await res.json()) as T & { error?: string } };
};
/** What goes out beside a call. */
const settle = () => turns(120);
const copy = async (limits: Partial<Record<Product, number | null>>, more: object = {}) => {
  await run("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('limits', ?)", JSON.stringify({ copy: limits, warn: [], studio_share: 100, ...more }));
};
let now = 0;
const at = (time: number) => (vi.useFakeTimers({ toFake: ["Date"] }), vi.setSystemTime((now = time)));
/** What an app wrote or holds, and then what the copy notices. */
const uses = async (app: string, use: Partial<Record<"rows_written" | "requests" | "storage", number>>) => {
  const { rows_written = 0, requests = 0, storage = 0 } = use;
  await run("INSERT OR REPLACE INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage) VALUES (?, ?, 0, ?, 0, 0, '{}', ?, ?)", app, dateOf(now), requests, rows_written, storage);
  await judge(env.DB, now);
  await settle();
};
const toOwner = () => post.sent.filter(({ to }) => to === owner.email);
const heard = () => {
  const { sent } = post;
  post.sent = [];
  return sent;
};
const news = () => heard().map(({ to, subject }) => `${to.split("@")[0]}: ${subject.replace("ScoreRoost: ", "")}`).sort();

let app: string; // Of Ann.
let own: string; // Of the owner of the copy.
let studio: string;
const make = async (who: Person, id: string) => {
  await who.signIn();
  const user = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(who.email).first<string>("id"))!;
  const { workspace } = await studioOf(env.DB, user);
  await run("INSERT INTO app (id, workspace, name, created, jurisdiction) VALUES (?, ?, ?, 1, 'eu')", id, workspace, id);
  return { user, workspace };
};

beforeAll(async () => {
  [app, own] = ["anns-game", "own-game"];
  studio = (await make(ann, app)).workspace;
  await make(owner, own);
});
beforeEach(async () => {
  Object.assign(env, {
    MAIL_FROM: "alerts@scoreroost.test",
    EMAIL: {
      send: async (mail: Mail) => {
        const code = post.fails(mail);
        if (code) throw Object.assign(new Error(`${mail.to} was refused`), { code });
        post.sent.push(mail);
      },
    },
  });
  for (const table of ["ops_setting", "ops_alert", "ops_audit", "ops_error", "usage_day", "spend_day"]) await run(`DELETE FROM ${table}`);
  await run("DELETE FROM verification");
  await run("UPDATE session SET expiresAt = '2099-01-01T00:00:00.000Z'"); // One of these tests looks at another month.
  await run("UPDATE workspace SET guard = NULL, own_limits = NULL");
  await run("UPDATE app SET guard = NULL, limits_json = NULL, test_of = NULL");
  await run("INSERT INTO job_run (job, started, ended, ok) SELECT value, ?1, ?1, 1 FROM json_each('[\"clean\"]') WHERE NOT EXISTS (SELECT 1 FROM job_run)", Date.now());
  Object.assign(post, { sent: [], fails: () => undefined });
  vi.spyOn(console, "error").mockImplementation(() => {});
  at(Date.parse(`${dateOf(Date.now())}T12:00:00Z`));
});
afterEach(async () => {
  await settle();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
/** The hourly job, without what it says about jobs and backups. */
const hourly = async (hours = 0) => {
  if (hours) at(now + hours * HOUR);
  await watch(env, now);
  post.sent = post.sent.filter(({ subject }) => !/job|backup|far more/.test(subject));
};

describe("a limit that stops something", () => {
  it("is mailed when the copy notices, for strangers and then for all, with the number, the time and what goes on", async () => {
    await copy({ rows_written: 1000 });
    await uses(app, { rows_written: 600 });
    expect(heard()).toEqual([]);
    await uses(app, { rows_written: 710 });
    const [first] = toOwner();
    expect(first!.subject).toBe("ScoreRoost: calls from games and visitors stopped, by the limit for scores and changes");
    expect(first!.text).toBe(`Games and visitors have used their part of the limit for scores and changes: 710 of 1,000 today.\nCalls straight from your games are refused until midnight UTC when they save something. Boards still show, and your own server still gets through.\nChange it on the desk: ${SITE}/ops/limits`);
    heard();
    await uses(app, { rows_written: 910 });
    expect(toOwner().map(({ subject }) => subject)).toEqual(["ScoreRoost: the limit for scores and changes is reached"]);
    expect(toOwner()[0]!.text).toContain("players can still be deleted");
    heard();
    // Nothing is said twice, also not by the hourly job, and going back is no news.
    await hourly(1);
    await uses(app, { rows_written: 750 });
    await uses(app, { rows_written: 950 });
    expect(heard()).toEqual([]);
  });

  it("is mailed for games, for reads and for all, each once, and a jump over two of them is one line", async () => {
    await copy({ requests: 1000 });
    for (const [requests, subject] of [[710, "calls from games and visitors stopped, by the limit for calls"], [810, "boards cannot be loaded, by the limit for calls"], [910, "the limit for calls is reached"]] as const) {
      await uses(app, { requests });
      expect(toOwner().map((mail) => mail.subject), String(requests)).toEqual([`ScoreRoost: ${subject}`]);
      if (requests === 810) expect(toOwner()[0]!.text).toContain("Calls that only read have used their part of the limit for calls: 810 of 1,000 today.\nBoards, ranks and progress cannot be loaded until midnight UTC, not even by your own server. It can still send scores");
      heard();
    }
    for (const requests of [850, 750, 950]) await uses(app, { requests });
    await hourly(1);
    expect(heard()).toEqual([]);

    // A studio with a number of its own, which goes from under the first point to over the second.
    await run("DELETE FROM verification"); // Its owner had three mails today, about the whole copy.
    await copy({ requests: 100_000 });
    await run("UPDATE workspace SET own_limits = ? WHERE id = ?", JSON.stringify({ requests: { n: 1000, per: "day" } }), studio);
    await uses(app, { requests: 850 });
    const [mail, ...more] = heard();
    expect([more, mail!.to, mail!.subject]).toEqual([[], ann.email, "A limit stops boards and other reads in your studio"]);
    expect(mail!.text).not.toContain("Games and visitors");
  });

  it("is mailed for games too when reads stopped before them, by the copy's number and by a studio's own", async () => {
    const all: string[][] = [];
    await copy({ requests: 1000 }, { reads: 50, strangers: 70 });
    for (const requests of [510, 710, 890]) { await uses(app, { requests }); all.push(news()); }
    await copy({ requests: 100_000 }, { reads: 50, strangers: 70 });
    await run("DELETE FROM verification");
    await run("UPDATE workspace SET own_limits = ? WHERE id = ?", JSON.stringify({ requests: { n: 1000, per: "day" } }), studio);
    for (const requests of [510, 710, 890]) { await uses(app, { requests }); all.push(news()); }
    expect(all).toEqual([
      ["ann: A limit of your studio is reached", "owner: boards cannot be loaded, by the limit for calls"],
      ["ann: A limit of your studio is reached", "owner: calls from games and visitors stopped, by the limit for calls"],
      [],
      ["ann: A limit stops boards and other reads in your studio"],
      ["ann: A limit stops games and visitors in your studio"],
      [],
    ]);
  });

  it("is one mail with two judges and the hourly job at once", async () => {
    await copy({ rows_written: 1000 });
    await run("INSERT INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage) VALUES (?, ?, 0, 0, 0, 0, '{}', 950, 0)", app, dateOf(now));
    await Promise.all([judge(env.DB, now), judge(env.DB, now), hourly()]);
    await settle();
    expect(toOwner()).toHaveLength(1);
    expect(post.sent.filter(({ to }) => to === ann.email)).toHaveLength(1);
  });

  it("puts several into one mail, with the warnings, and a stop takes the place of the warning about the same limit", async () => {
    await copy({ rows_written: 1000, requests: 1000, neurons: 100 }, { warn: [50, 75, 90] });
    await run("INSERT INTO spend_day (day, workspace, neurons) VALUES (?, '', 60)", dateOf(now));
    await run("INSERT INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage) VALUES (?, ?, 0, 950, 0, 0, '{}', 950, 0)", own, dateOf(now));
    await hourly();
    const [mail, ...more] = toOwner();
    heard();
    expect([more, mail!.subject]).toEqual([[], "ScoreRoost: 3 limits are near or reached"]);
    expect(mail!.text).toContain("60% of today's limit for AI checks is used: 60 of 100.");
    expect(mail!.text).not.toMatch(/9\d% of today/);
    await hourly(1);
    expect(heard()).toEqual([]);
  });

  it("never delays or fails the call that caused it", async () => {
    await copy({ rows_written: 1000 });
    let let_go = () => {};
    Object.assign(env, { EMAIL: { send: () => new Promise<void>((done) => (let_go = done)) } });
    await uses(own, { rows_written: 950 }); // It comes back although the mail hangs.
    let_go();
    await settle();
    Object.assign(env, { EMAIL: { send: () => Promise.reject(new Error("no")) } });
    await copy({ rows_written: 900 });
    await expect(judge(env.DB, now)).resolves.toBeUndefined();
  });

  it("is tried again by the hourly job when the mail did not go out", async () => {
    await copy({ rows_written: 1000 });
    post.fails = () => "E_INTERNAL_SERVER_ERROR";
    await uses(own, { rows_written: 950 });
    expect(heard()).toEqual([]);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM ops_alert WHERE cause GLOB 'limit*'").first("n")).toBe(0);
    post.fails = () => undefined;
    await hourly(1);
    expect(news()).toContain("owner: the limit for scores and changes is reached");
  });

  it("is news again with another number on the same day", async () => {
    await copy({ rows_written: 1000 });
    await uses(own, { rows_written: 950 });
    heard();
    await copy({ rows_written: 2000 });
    await uses(own, { rows_written: 950 });
    expect(heard()).toEqual([]);
    await uses(own, { rows_written: 1900 });
    expect(toOwner()).toHaveLength(1);
    expect(toOwner()[0]!.text).toContain("1,900 of 2,000");
  });

  it("is one mail in 24 hours for stored data that goes back and forth", async () => {
    await copy({ stored: 1e9 });
    for (let hour = 0; hour < 6; hour++) {
      await uses(own, { storage: 0.95e9 });
      await uses(own, { storage: 0.5e9 });
      at(now + 5 * HOUR);
    }
    const mails = toOwner();
    heard();
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toContain("until something is deleted or the limit is higher");
    // A day of rest, and then it is news.
    at(now + 25 * HOUR);
    await uses(own, { storage: 0.95e9 });
    expect(toOwner()).toHaveLength(1);
  });

  it("says when a limit of the month opens again", async () => {
    at(Date.parse("2027-03-10T12:00:00Z"));
    await copy({ rows_written: null }, { plan: "paid" });
    await copy({ rows_written: 1000 }, { plan: "paid" });
    await run("INSERT INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage) VALUES (?, '2027-03-02', 0, 0, 0, 0, '{}', 1000, 0)", own);
    await uses(own, { rows_written: 100 });
    const [mail] = toOwner();
    expect(mail!.text).toContain("this month");
    expect(mail!.text).toContain("until 1 April 2027, when the month of the limits starts again");
  });

  it("is no news for a number of 0, for what came yesterday, or when the owner stops everything", async () => {
    await copy({ rows_written: 0 });
    await uses(own, { rows_written: 10 });
    expect(toOwner()).toEqual([]);
    // Some minutes after midnight an app reports what it used the day before.
    await copy({ rows_written: 1000 });
    at(Date.parse(dateOf(now)) + DAY + 60_000);
    await run("INSERT OR REPLACE INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage) VALUES (?, ?, 0, 0, 0, 0, '{}', 5000, 0)", own, dateOf(now - DAY));
    await judge(env.DB, now, true);
    await settle();
    await desk("/settings", "PATCH", { intake: "off" });
    await hourly();
    expect(heard()).toEqual([]);
  });

  it("does not hear of a limit that is quiet, and the desk shows it all the same", async () => {
    const { settings: before } = (await desk<OpsLimits>("/limits")).body;
    expect(before.quiet).toEqual([]);
    expect((await desk("/limits", "PUT", { ...before, quiet: ["nothing"] })).status).toBe(400);
    const { body } = await desk<OpsLimits>("/limits", "PUT", { ...before, copy: { rows_written: 1000 }, quiet: ["rows_written", "rows_written"] });
    expect(body.settings.quiet).toEqual(["rows_written"]);
    await uses(own, { rows_written: 950 });
    await hourly();
    expect(toOwner()).toEqual([]);
    expect((await desk<OpsLimits>("/limits")).body.lines.find(({ product }) => product === "rows_written")!.full).toEqual({ who: "all", level: "copy" });
    expect((await desk<OpsOverview>("/overview")).body.needs.map(({ kind }) => kind)).toContain("budget");
  });

  it("sends 10 a day at most, however often limits open and close, and what is left out goes into the next one", async () => {
    for (let i = 1; i <= 14; i++) {
      await copy({ rows_written: 1000 + i });
      await uses(own, {});
      await uses(own, { rows_written: 950 });
    }
    expect(toOwner()).toHaveLength(10);
    heard();
    at(now + DAY);
    await hourly();
    const [mail, ...more] = toOwner();
    heard();
    expect(more).toEqual([]);
    expect(mail!.text.match(/950 of 1,01[1-4] today/g)).toHaveLength(4);
    await hourly(1);
    expect(heard()).toEqual([]);
  });

  it("claims nothing without a sender or with alerts off, so the first mail after that tells what is full then", async () => {
    await copy({ rows_written: 1000 });
    Object.assign(env, { MAIL_FROM: "" });
    await uses(own, { rows_written: 950 });
    Object.assign(env, { MAIL_FROM: "alerts@scoreroost.test" });
    await run("INSERT INTO ops_setting (name, value) VALUES ('alerts', 'off')");
    await hourly();
    expect(toOwner()).toEqual([]); // The switch is for the alerts of the copy, and not for what a studio hears.
    await run("DELETE FROM ops_setting WHERE name = 'alerts'");
    await hourly(1);
    expect(news()).toContain("owner: the limit for scores and changes is reached");
  });

  it("says a full limit for mail by mail, and that mail is not in the count", async () => {
    await copy({ mails: 10 });
    await run("INSERT INTO spend_day (day, workspace, mails) VALUES (?, '', 10)", dateOf(now));
    await judge(env.DB, now);
    await settle();
    expect(news()).toEqual(["owner: the limit for mail is reached"]);
    expect(await takeMail(env.DB, "usual", now)).toBe(false);
    expect(await env.DB.prepare("SELECT mails FROM spend_day").first("mails")).toBe(10);
  });

  it("says a full database, and only warns about requests to the Worker", async () => {
    await copy({ d1_stored: 1e9 });
    await saveStores(env.DB, { r2_stored: 0, d1_stored: 0.95e9 }, now);
    await tellStops(now); // As the hourly job does after it measured.
    expect(news()).toEqual(["owner: the limit for the size of the database is reached"]);
    await copy({ worker_requests: 100 });
    await run("INSERT OR REPLACE INTO spend_day (day, workspace, worker_requests) VALUES (?, '', 500)", dateOf(now));
    await judge(env.DB, now);
    await settle();
    expect(heard()).toEqual([]);
  });
});

describe("a limit that refuses before its count is at the end", () => {
  /** In a month of 31 days nothing ends at a whole number. */
  const january = () => at(Date.parse("2027-01-10T12:00:00Z"));
  const told = async () => (await judge(env.DB, now), await settle(), heard().filter(({ to }) => to === owner.email).map(({ subject }) => subject.replace("ScoreRoost: ", "")));

  it("is told for mail: first the part of strangers, and then all of it", async () => {
    january();
    while (await takeMail(env.DB, "last", now));
    expect(await told()).toEqual(["a part of the limit for mail is used up"]);
    while (await takeMail(env.DB, "usual", now));
    expect(await told()).toEqual(["the limit for mail is reached"]);
    expect((await desk<OpsLimits>("/limits")).body.lines.find(({ product }) => product === "mails")!.full).toEqual({ who: "all", level: "copy" });
  });

  it("does not count codes to players against what strangers have of the mails of the copy", async () => {
    await copy({ mails: 3000 });
    await run("INSERT INTO spend_day (day, workspace, mails) VALUES (?, ?, 150)", dateOf(now), studio);
    expect(await told()).toEqual([]);
    expect(await takeMail(env.DB, "last", now)).toBe(true);
  });

  it("is told for AI checks", async () => {
    await copy({ neurons: 1000 });
    while (await reserveNeurons(env.DB, app, 7, now));
    expect(await told()).toEqual(["the limit for AI checks is reached"]);
    // With a small limit it is not full before anything was asked.
    await copy({ neurons: 10 });
    await run("UPDATE usage_day SET neurons = 1");
    expect(await told()).toEqual([]);
  });
});

describe("what a mail about a limit says", () => {
  const near = async (limits: Partial<Record<Product, number>>, more: object, spent: string, n: number) => {
    await copy(limits, { warn: [50], ...more });
    await run(`INSERT OR REPLACE INTO spend_day (day, workspace, ${spent}) VALUES (?, '', ?)`, dateOf(now), n);
    await hourly();
    return toOwner().at(-1)!.text;
  };

  it("names both points before it stops, and what stops there", async () => {
    await copy({ rows_written: 1000, requests: 1000, stored: 1e9 }, { warn: [50], strangers: 60 });
    await run("INSERT INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage) VALUES (?, ?, 0, 550, 0, 0, '{}', 550, 550000000)", own, dateOf(now));
    await hourly();
    const { text } = toOwner()[0]!;
    expect(text).toContain("At 60% of what one day may use, this stops first: Calls straight from your games are refused then when they save something.");
    expect(text).toContain("At 90% of what one day may use it counts as full. Nothing new is saved then");
    expect(text).toContain("All calls are refused then, also those that only read.");
    expect(text).toContain("At 60% of it, this stops first");
    expect(text.match(/At 80% of what one day may use, reads stop so that scores can go on: Boards, ranks and progress cannot be loaded then/g)).toHaveLength(1); // For calls, and not for rows or data.
    expect(text).not.toMatch(/new calls are refused|\{/);
  });

  it("leaves reads out when they stop with everything else, and calls nothing the first that is not", async () => {
    const said = async (more: object) => {
      await run("DELETE FROM ops_alert");
      await copy({ requests: 1000 }, { warn: [50], ...more });
      await run("INSERT OR REPLACE INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage) VALUES (?, ?, 0, 550, 0, 0, '{}', 0, 0)", own, dateOf(now));
      await hourly();
      return toOwner().at(-1)!.text;
    };
    expect(await said({ reads: 90 })).not.toContain("reads stop");
    expect(await said({ reads: 65, strangers: 75 })).toMatch(/At 75% of what one day may use, this stops: .*At 65% of what one day may use, reads stop/);
  });

  it("says for reads of files the one point that there is", async () => {
    const text = await near({ r2_b: 1000 }, {}, "r2_b", 520);
    // The stop at an even day came already, and that is what is told.
    expect(text).toContain("default pictures");
    expect(text).not.toContain("At 90%");
  });

  it("tells a studio no percentage of the copy", async () => {
    await copy({}, { warn: [50], strangers: 61 });
    await run("UPDATE workspace SET own_limits = ? WHERE id = ?", JSON.stringify({ rows_written: { n: 1000, per: "day" } }), studio);
    await uses(app, { rows_written: 550 });
    await hourly();
    const mail = post.sent.find(({ to }) => to === ann.email)!;
    expect(mail.text).toContain("Some time before the limit, this stops first");
    expect(mail.text).not.toContain("61%");
  });

  it.each([[7, "The newest 7 of each app stay."], [1, "The newest one of each app stays."], [null, "large apps can get no new backup"]])("says what the nights do with full file storage, with %s backups", async (backups, says) => {
    await copy({ r2_stored: 1e9 }, { backups });
    await saveStores(env.DB, { r2_stored: 0.95e9 }, now);
    await tellStops(now);
    const { text } = toOwner()[0]!;
    expect(text).toContain("New pictures are refused");
    expect(text).toContain(says);
    expect(text.includes("lose their oldest backups")).toBe(backups !== null);
  });
});

describe("a run that is cut off", () => {
  const broken = async (run_: () => Promise<unknown>) => {
    await run("CREATE TRIGGER no_counts BEFORE INSERT ON verification BEGIN SELECT raise(ABORT, 'no'); END");
    await run_().catch(() => {});
    await run("DROP TRIGGER no_counts");
  };

  it("loses no mail to the owner when D1 fails after the claim", async () => {
    await copy({ rows_written: 1000 });
    await run("INSERT INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage) VALUES (?, ?, 0, 0, 0, 0, '{}', 950, 0)", own, dateOf(now));
    await judge(env.DB, now, false, true, false);
    await broken(() => tellLimits(env, [], now));
    expect(toOwner()).toEqual([]);
    await tellLimits(env, [], now);
    expect(toOwner().map(({ subject }) => subject)).toEqual(["ScoreRoost: the limit for scores and changes is reached"]);
  });

  it("keeps the words when it ends between the claim and the mail, and tells them once", async () => {
    await copy({ rows_written: 1000 });
    await uses(own, { rows_written: 950 });
    heard();
    // What such a run leaves behind.
    await run("UPDATE ops_alert SET waits = 'It stopped.', waiting = ?, kind = 'limits' WHERE cause GLOB 'limit reached*all*'", now);
    await hourly();
    expect(toOwner()).toEqual([]); // That mail can still be on its way.
    await hourly(1);
    expect(toOwner().map(({ text }) => text)).toEqual([expect.stringContaining("It stopped.")]);
    heard();
    await hourly(1);
    expect(toOwner()).toEqual([]);
  });

  it("does not hold back the other alerts of the hourly job", async () => {
    await copy({ rows_written: 1000 });
    await run("INSERT INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage) VALUES (?, ?, 0, 0, 0, 0, '{}', 950, 0)", own, dateOf(now));
    await run("UPDATE job_run SET started = ?1, ended = ?1", now - 40 * HOUR);
    await broken(() => watch(env, now));
    await run("UPDATE job_run SET started = ?1, ended = ?1", now);
    expect(post.sent.some(({ subject }) => subject.includes("is late"))).toBe(true);
  });
});

describe("the owner of a studio", () => {
  it("hears the number of the desk when that is the lower one, and not that they can change it", async () => {
    await run("UPDATE workspace SET own_limits = ?, limits_json = ? WHERE id = ?", JSON.stringify({ rows_written: { n: 1000, per: "day" } }), JSON.stringify({ most: { rows_written: { n: 500, per: "day" } } }), studio);
    await copy({}, { warn: [25] });
    await uses(app, { rows_written: 300 });
    await hourly();
    expect(heard()).toEqual([]); // Their own number counts for nothing, so it is not near.
    await uses(app, { rows_written: 480 });
    const [mail, ...more] = heard();
    await run("UPDATE workspace SET limits_json = NULL");
    expect(more).toEqual([]);
    expect(mail!.text).toContain("480 of 500 today.");
    expect(mail!.text).toContain("Only the person who runs ScoreRoost for you can change this limit.");
    expect(mail!.text).not.toContain("1,000");
  });

  it("hears that parts of the copy are used up, and not nearly", async () => {
    await copy({ rows_written: 1000, requests: 1000 }, { studio_share: 50 });
    await uses(app, { rows_written: 460, requests: 460 });
    const mail = heard().find(({ to }) => to === ann.email)!;
    expect(mail.subject).toBe("2 limits in your studio are near or reached");
    expect(mail.text).toContain("All calls are refused");
  });

  it("hears once of stored data that was full for days and then is less", async () => {
    await run("UPDATE workspace SET own_limits = ? WHERE id = ?", JSON.stringify({ stored: { n: 1e9, per: "stored" } }), studio);
    await uses(app, { storage: 0.95e9 });
    for (let i = 0; i < 6; i++) {
      at(now + 5 * HOUR);
      await uses(app, { storage: 0.95e9 });
      await hourly();
    }
    await uses(app, { storage: 0.75e9 });
    await hourly();
    expect(heard().filter(({ to }) => to === ann.email).map(({ subject }) => subject)).toEqual(["A limit of your studio is reached"]);
  });

  it("is written to by turns when the whole copy is full, with few queries for each", async () => {
    const people = await Promise.all(["a", "b", "c", "d", "e", "f", "g"].map(async (name) => {
      const user = `crowd-${name}`;
      await run("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, '', ?2, 1, '2026-01-01', '2026-01-01')", user, `${user}@scoreroost.test`);
      await run("INSERT INTO workspace (id, name, created) VALUES (?1, ?1, 1)", user);
      await run("INSERT INTO member VALUES (?1, ?1, 'owner', 1)", user);
      await run("INSERT INTO app (id, workspace, name, created, jurisdiction) VALUES (?1, ?1, ?1, 1, 'eu')", user);
      return user;
    }));
    await copy({ rows_written: 1000 });
    await run("INSERT INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage) VALUES (?, ?, 0, 0, 0, 0, '{}', 950, 0)", own, dateOf(now));
    await judge(env.DB, now, false, true, false);
    const asked = vi.spyOn(env.DB, "prepare");
    await tellLimits(env, [], now);
    expect(asked.mock.calls.length).toBeLessThan(50);
    asked.mockRestore();
    const to = () => heard().map(({ to }) => to).filter((to) => to !== owner.email);
    const rounds = [to()];
    for (let i = 0; i < 3; i++) await tellLimits(env, [], now), rounds.push(to());
    expect(rounds.map((round) => round.length)).toEqual([3, 3, 2, 0]);
    expect(new Set(rounds.flat()).size).toBe(8);
    for (const user of people) for (const [table, column] of [["app", "id"], ["member", "user"], ["workspace", "id"], ["user", "id"]]) await run(`DELETE FROM ${table} WHERE ${column} = ?`, user);
  });

  it("whose address Cloudflare refuses takes 3 places in the limit for mail a day, and no more", async () => {
    await copy({ rows_written: 1000 });
    post.fails = ({ to }) => (to === ann.email ? "E_RECIPIENT_PLAN_RESTRICTED" : undefined);
    await uses(own, { rows_written: 950 });
    for (let i = 0; i < 8; i++) await hourly(1);
    expect(await env.DB.prepare("SELECT sum(mails) AS n FROM spend_day").first("n")).toBe(3);
  });

  it("hears that a limit of their own stopped something, with their numbers", async () => {
    await run("UPDATE workspace SET own_limits = ? WHERE id = ?", JSON.stringify({ rows_written: { n: 500, per: "day" } }), studio);
    await uses(app, { rows_written: 480 });
    const [mail, ...more] = heard();
    expect(more).toEqual([]);
    expect([mail!.to, mail!.subject]).toEqual([ann.email, "A limit of your studio is reached"]);
    expect(mail!.text).toContain("480 of 500 today.");
    expect(mail!.text).toContain("You set this limit yourself");
  });

  it("hears that the copy is full, without its numbers, and the owner of the copy hears it once", async () => {
    await copy({ rows_written: 1234 });
    await uses(app, { rows_written: 1200 });
    const mails = heard();
    expect(mails.map(({ to }) => to).sort()).toEqual([ann.email, owner.email]);
    const { text } = mails.find(({ to }) => to === ann.email)!;
    expect(text).toContain("The whole ScoreRoost that your studio is in has reached a limit.");
    expect(text).toContain("Only the person who runs ScoreRoost for you can change this limit.");
    expect(text).not.toMatch(/1,?2\d\d/);
  });

  it("gets 3 of these a day at most", async () => {
    for (let i = 1; i <= 5; i++) {
      await run("UPDATE workspace SET own_limits = ? WHERE id = ?", JSON.stringify({ rows_written: { n: 500 + i, per: "day" } }), studio);
      await uses(app, {});
      await uses(app, { rows_written: 480 });
    }
    expect(heard()).toHaveLength(3);
  });

  it("hears nothing about the share of a test app, and neither does the copy", async () => {
    await run("UPDATE app SET test_of = ? WHERE id = ?", own, app);
    await copy({ rows_written: 1000 }, { test_share: 10 });
    await uses(app, { rows_written: 200 });
    await hourly();
    expect(heard()).toEqual([]);
  });
});

describe("where the alerts go", () => {
  const codeIn = () => /^\d{6}/.exec(post.sent.at(-1)!.text)![0];
  const confirmed = async () => {
    await desk("/mail/test", "POST", { to: OTHER });
    return desk<OpsMail>("/mail/confirm", "POST", { to: OTHER, code: codeIn() });
  };

  it("is the sign-in address until the code from the test mail was typed, and one click brings it back", async () => {
    const sent = await desk<TestMail>("/mail/test", "POST", { to: "Alerts@Example.com" });
    expect(sent.body).toMatchObject({ sent: true, why: null, now: { alert_to: null, owner: owner.email, tests_left: 9, mail: { state: "works" } } });
    expect(JSON.stringify(sent.body)).not.toContain(codeIn());
    const code = codeIn();
    await alert("jobs", "one", DAY, "One", "x");
    expect(post.sent.at(-1)!.to).toBe(owner.email);
    expect((await desk<OpsMail>("/mail/confirm", "POST", { to: OTHER, code })).body.alert_to).toBe(OTHER);
    expect((await desk("/mail/confirm", "POST", { to: OTHER, code })).body.error).toBe("wrong_code"); // Once.
    await alert("jobs", "two", DAY, "Two", "x");
    expect(post.sent.at(-1)).toMatchObject({ to: OTHER, subject: "ScoreRoost: Two" });
    await copy({ rows_written: 1000 });
    heard();
    await uses(own, { rows_written: 950 });
    expect(heard().map(({ to }) => to).sort()).toEqual([OTHER, ann.email]);
    expect((await desk<OpsMail>("/mail/alert-to", "DELETE")).body.alert_to).toBeNull();
    await alert("jobs", "three", DAY, "Three", "x");
    expect(post.sent.at(-1)!.to).toBe(owner.email);
  });

  it("proves with the sign-in address that mail arrives", async () => {
    await confirmed();
    await desk("/mail/test", "POST", {});
    expect(post.sent.at(-1)!.to).toBe(owner.email);
    expect((await desk<OpsMail>("/mail/confirm", "POST", { code: codeIn() })).body.alert_to).toBeNull();
  });

  it("takes a code for 10 minutes, with 5 tries, for its address only, and the newest one", async () => {
    const ask = async () => (await desk("/mail/test", "POST", { to: OTHER }), codeIn());
    const tell = async (code: string, to = OTHER) => (await desk("/mail/confirm", "POST", { to, code })).status;
    const old = await ask();
    let code = await ask();
    while (code === old) code = await ask();
    expect([await tell(old), await tell(code, "eve@example.com")]).toEqual([422, 422]);
    expect(await tell(code)).toBe(200);
    code = await ask();
    at(now + 11 * 60_000);
    expect(await tell(code)).toBe(422);
    code = await ask();
    const wrong = code === "000000" ? "000001" : "000000";
    for (let i = 0; i < 5; i++) expect(await tell(wrong)).toBe(422);
    expect(await tell(code)).toBe(422);
    // It stands nowhere as it is.
    const kept = JSON.stringify((await env.DB.prepare("SELECT * FROM verification").all()).results);
    expect(kept).not.toMatch(new RegExp(`${OTHER}|"${code}"`));
  });

  it("sends 10 tests a day, and refuses a wrong address and a wrong form", async () => {
    for (const body of [{ to: "nobody" }, { to: OTHER, more: 1 }]) expect((await desk("/mail/test", "POST", body)).status).toBe(400);
    expect((await desk("/mail/confirm", "POST", { code: "12345" })).status).toBe(400);
    for (let i = 0; i < 10; i++) expect((await desk("/mail/test", "POST", {})).status).toBe(200);
    expect(await desk("/mail/test", "POST", {})).toMatchObject({ status: 429, body: { error: "too_many_test_mails" } });
    expect(post.sent).toHaveLength(10);
    Object.assign(env, { MAIL_FROM: "" });
    expect(await desk("/mail/test", "POST", {})).toMatchObject({ status: 409, body: { error: "no_mail_sender" } });
  });

  it("falls back to the sign-in address when a mail to it fails", async () => {
    await confirmed();
    post.fails = ({ to }) => (to === OTHER ? "E_RECIPIENT_SUPPRESSED" : undefined);
    heard();
    await alert("jobs", "four", DAY, "Four", "x");
    const mail = post.sent.find(({ subject }) => subject === "ScoreRoost: Four")!;
    expect(mail.to).toBe(owner.email);
    expect(mail.text).toContain("could not go to the address that you chose for alerts");
    expect(mail.text).not.toContain(OTHER);
    // The desk says it as long as it is so, although email works.
    const now = async () => (await desk<OpsMail>("/mail")).body;
    expect(await now()).toMatchObject({ alert_to: OTHER, alert_to_fails: { code: "E_RECIPIENT_SUPPRESSED" }, mail: { state: "works" } });
    post.fails = () => undefined;
    await alert("jobs", "four again", DAY, "Four", "x");
    expect((await now()).alert_to_fails).toBeNull();
  });

  it("raises no alert when the test mail itself is refused, because the page says it", async () => {
    post.fails = ({ to }) => (to === "typo@example.com" ? "E_RECIPIENT_NOT_ALLOWED" : undefined);
    expect((await desk<TestMail>("/mail/test", "POST", { to: "typo@example.com" })).body).toMatchObject({ sent: false, why: { code: "E_RECIPIENT_NOT_ALLOWED" } });
    await settle();
    expect(post.sent).toEqual([]);
    expect((await env.DB.prepare("SELECT 1 FROM ops_error").all()).results).toEqual([]);
  });

  it("stands in no audit line, log, error or answer of the settings", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await confirmed();
    post.fails = () => "E_DELIVERY_FAILED";
    await alert("jobs", "five", DAY, "Five", "x");
    await settle();
    await desk("/mail/alert-to", "DELETE");
    await desk("/mail/alert-to", "DELETE"); // A second click changes nothing, and writes no line.
    const lines = (await env.DB.prepare("SELECT what, detail FROM ops_audit WHERE what = 'setting.alert_to' ORDER BY id").all()).results;
    expect(lines).toEqual([{ what: "setting.alert_to", detail: "alert_to changed" }, { what: "setting.alert_to", detail: "alert_to back to the sign-in address" }]);
    const errors = (await env.DB.prepare("SELECT * FROM ops_error").all()).results;
    expect(errors.length).toBeGreaterThan(0);
    expect(JSON.stringify([errors, log.mock.calls, (await desk("/settings")).body, (await desk("/audit")).body])).not.toContain("alerts@");
  });

  it("goes with a new owner and with the account", async () => {
    await confirmed();
    const before = env.OPS_ROOT_EMAIL;
    Object.assign(env, { OPS_ROOT_EMAIL: "new-owner@scoreroost.test" });
    await alert("jobs", "six", DAY, "Six", "x");
    expect(post.sent.at(-1)!.to).toBe("new-owner@scoreroost.test");
    await hourly();
    Object.assign(env, { OPS_ROOT_EMAIL: before });
    expect(await row("alert_to")).toBeNull();
    const leaves = new Person("leaves@scoreroost.test");
    await leaves.signIn();
    const user = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(leaves.email).first<string>("id"))!;
    expect(user).toBeTruthy();
    Object.assign(env, { OPS_ROOT_EMAIL: leaves.email });
    await run("INSERT INTO ops_setting (name, value) VALUES ('alert_to', ?)", JSON.stringify({ to: OTHER }));
    await deletePerson(env, user);
    Object.assign(env, { OPS_ROOT_EMAIL: before });
    expect(await row("alert_to")).toBeNull();
  });
});

describe("whether email works", () => {
  const state = async () => (await desk<OpsMail>("/mail")).body.mail;

  it("comes from real sends: no sender, not tested, works, and not tested again with another sender", async () => {
    expect(await state()).toMatchObject({ state: "not_tested", since: null });
    await deliver(env, { to: owner.email, subject: "s", text: "t" });
    expect(await state()).toMatchObject({ state: "works", since: now, next: null });
    Object.assign(env, { MAIL_FROM: "other@scoreroost.test" });
    expect((await state()).state).toBe("not_tested");
    Object.assign(env, { MAIL_FROM: "" });
    const none = await state();
    expect(none.state).toBe("no_sender");
    expect(none.link).toBeNull(); // The page takes the address itself.
    expect((await desk("/mail/test", "POST", {})).body.error).toBe("no_mail_sender");
  });

  describe("a sender from the desk", () => {
    const test = async (body: object) => (await desk<TestMail>("/mail/test", "POST", body)).body;
    const lines = async () => (await env.DB.prepare("SELECT detail FROM ops_audit WHERE what LIKE 'setting.%mail_from' ORDER BY id").all<{ detail: string }>()).results.map(({ detail }) => detail);

    it("is saved with its test mail, and all mail comes from it", async () => {
      Object.assign(env, { MAIL_FROM: "" });
      expect(await canMail(env)).toBe(false);
      expect(await test({ from: "Scores@Studio.example" })).toMatchObject({ sent: true, now: { from: "scores@studio.example", players_from: null, mail: { state: "works" } } });
      expect(post.sent.at(-1)).toMatchObject({ from: { email: "scores@studio.example" }, to: owner.email });
      await alert("jobs", "from the desk", DAY, "Seven", "x");
      expect(post.sent.at(-1)!.from.email).toBe("scores@studio.example");
      await test({ from: "scores@studio.example" });
      expect(await lines()).toEqual(["mail_from changed"]);
    });

    it("stays while nothing worked before, so that the person comes back to it, and never replaces one that works before its own mail went out", async () => {
      Object.assign(env, { MAIL_FROM: "" });
      post.fails = ({ from }) => (from.email.endsWith("@new.example") ? "E_SENDER_DOMAIN_NOT_AVAILABLE" : undefined);
      expect(await test({ from: "a@new.example" })).toMatchObject({ sent: false, why: { says: expect.stringContaining("new.example") }, now: { from: "a@new.example", mail: { state: "fails" } } });
      expect(await test({ from: "a@old.example" })).toMatchObject({ sent: true, now: { from: "a@old.example" } });
      expect(await test({ from: "b@new.example" })).toMatchObject({ sent: false, now: { from: "a@old.example", mail: { state: "works" } } });
      post.fails = () => undefined;
      expect(await test({ from: "b@new.example" })).toMatchObject({ sent: true, now: { from: "b@new.example", mail: { state: "works" } } });
    });

    it("replaces no other one before its own mail went out, also when that one fails for a moment or was never tested", async () => {
      const works = env.MAIL_FROM;
      const slip = () => test({ from: "a@slip.example" });
      const fails = (code: string) => (post.fails = ({ from }) => (from.email.endsWith("@slip.example") ? "E_SENDER_DOMAIN_NOT_AVAILABLE" : code));
      fails("E_RATE_LIMIT_EXCEEDED");
      expect(await slip()).toMatchObject({ sent: false, now: { from: works, mail: { state: "not_tested" } } });
      await deliver(env, { to: owner.email, subject: "s", text: "t" });
      expect(await slip()).toMatchObject({ sent: false, now: { from: works, mail: { state: "fails", code: "E_RATE_LIMIT_EXCEEDED" } } });
      expect(await lines()).toEqual([]);
    });

    it("keeps its state when a mail from the old one ends later", async () => {
      const slow = Promise.withResolvers<void>();
      const send = env.EMAIL.send;
      Object.assign(env.EMAIL, { send: async (mail: Mail) => (mail.subject === "slow" && (await slow.promise), send(mail as never)) });
      const old = deliver(env, { to: owner.email, subject: "slow", text: "t" });
      await turns(30);
      await test({ from: "scores@studio.example" });
      slow.resolve();
      await old;
      Object.assign(env.EMAIL, { send });
      expect((await desk<OpsMail>("/mail")).body).toMatchObject({ from: "scores@studio.example", mail: { state: "works" } });
    });

    it("is not one of its own for players when it is the usual one", async () => {
      expect(await desk("/mail/test", "POST", { players_from: env.MAIL_FROM })).toMatchObject({ status: 409, body: { error: "same_sender" } });
    });

    it("can be another one for the codes to players, which counts after its mail went out and has no code", async () => {
      post.fails = () => "E_SENDER_DOMAIN_NOT_AVAILABLE";
      await deliver(env, { to: owner.email, subject: "s", text: "t" });
      const before = await row("mail_state");
      expect(await test({ players_from: "codes@play.example" })).toMatchObject({ sent: false, now: { players_from: null } });
      post.fails = () => undefined;
      expect(await test({ players_from: "codes@play.example" })).toMatchObject({ sent: true, now: { from: env.MAIL_FROM, players_from: "codes@play.example" } });
      expect(post.sent.at(-1)!.text).not.toMatch(/\d{6}/);
      expect(await row("mail_state")).toBe(before); // It says nothing about the other sender.
      for (let i = 0; i < 2; i++) expect((await desk<OpsMail>("/mail/players-from", "DELETE")).body.players_from).toBeNull();
      expect(await lines()).toEqual(["player_mail_from changed", "player_mail_from back to the usual sender"]);
    });

    it("is one whole address, one at a time", async () => {
      for (const body of [{ from: "scores" }, { from: "" }, { players_from: "a b@c.example" }, { from: "a@b.example", players_from: "a@b.example" }]) expect((await desk("/mail/test", "POST", body)).status).toBe(400);
    });

    it("is remembered for the alert that the database is down, and guessed for nothing else", async () => {
      Object.assign(env, { MAIL_FROM: "" });
      await test({ from: "scores@studio.example" });
      const down = { ...env, DB: { prepare: () => { throw new Error("down"); } } } as unknown as Env;
      heard();
      expect(await sendAlert(down, "Down", "x")).toBe(true);
      expect(heard()).toMatchObject([{ from: { email: "scores@studio.example" }, to: owner.email }]);
      await expect(sendersOf(down)).rejects.toThrow("down");
      await expect(testMail(down, "x", owner.email, { from: "a@slip.example" })).rejects.toThrow("down");
      expect(heard()).toEqual([]);
      // Nobody takes it for a copy without a sender either: a notice that is lost is reported.
      await expect(canMail(down)).rejects.toThrow("down");
      const said = vi.spyOn(console, "error").mockImplementation(() => {});
      expect(await notify(down, { email: owner.email }, "key")).toBe(false);
      expect(JSON.stringify(said.mock.calls)).toContain("notice_failed");
      said.mockRestore();
    });

    it("lets go of the last failed alert of the one before", async () => {
      await env.DB.prepare("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('alert_to', ?)").bind(JSON.stringify({ to: "alerts@example.com", owner: ownerMark(env), failed: "E_SENDER_DOMAIN_NOT_CONFIGURED" })).run();
      expect((await desk<OpsMail>("/mail")).body.alert_to_fails).not.toBeNull();
      await test({ from: "scores@studio.example" });
      expect((await desk<OpsMail>("/mail")).body).toMatchObject({ alert_to: "alerts@example.com", alert_to_fails: null });
    });
  });

  it("fails by the sender or by a mail to the owner, and never by the receiver of another mail", async () => {
    const send = (to: string, code?: string) => ((post.fails = (mail) => (mail.to === to ? code : undefined)), deliver(env, { to, subject: "s", text: "t" }));
    await send(owner.email);
    for (const code of ["E_RECIPIENT_SUPPRESSED", "E_RECIPIENT_NOT_ALLOWED", "E_DELIVERY_FAILED", "E_RATE_LIMIT_EXCEEDED"]) await send("x@example.com", code);
    expect((await state()).state).toBe("works");
    post.fails = () => "E_SENDER_NOT_VERIFIED"; // It fails for everybody, so the alert about it does not arrive either.
    await deliver(env, { to: "x@example.com", subject: "s", text: "t" });
    await settle();
    expect(await state()).toMatchObject({ state: "fails", code: "E_SENDER_NOT_VERIFIED" });
    await send("x@example.com"); // The sender works again.
    expect((await state()).state).toBe("works");
    await send(owner.email, "E_RECIPIENT_SUPPRESSED");
    await send("x@example.com");
    expect(await state()).toMatchObject({ state: "fails", code: "E_RECIPIENT_SUPPRESSED", since: now });
    await send(owner.email);
    expect((await state()).state).toBe("works");
  });

  it("says that codes to other people need the paid plan, until one arrives", async () => {
    await deliver(env, { to: owner.email, subject: "s", text: "t" });
    post.fails = () => "E_RECIPIENT_PLAN_RESTRICTED";
    await sendMail(env, { to: "x@example.com", subject: "s", text: "t" });
    expect(await state()).toMatchObject({ state: "works", codes: expect.stringContaining("paid Workers plan") });
    post.fails = () => undefined;
    await deliver(env, { to: owner.email, subject: "s", text: "t" });
    expect((await state()).codes).not.toBeNull();
    await sendMail(env, { to: "x@example.com", subject: "s", text: "t" });
    expect((await state()).codes).toBeNull();
  });

  it("writes nothing for a mail that teaches nothing new, and nothing about the sender of the games", async () => {
    await deliver(env, { to: owner.email, subject: "s", text: "t" });
    const before = await row("mail_state");
    at(now + HOUR);
    await deliver(env, { to: owner.email, subject: "s", text: "t" });
    post.fails = () => "E_SENDER_NOT_VERIFIED";
    await deliver(env, { to: "x@example.com", subject: "s", text: "t", from: { email: "code@play.example", name: "Game" } });
    expect(await row("mail_state")).toBe(before);
    expect(before).not.toMatch(/@/);
  });

  it("has a sentence and a next step for each code, and keeps one that it does not know", async () => {
    for (const code of ["E_SENDER_DOMAIN_NOT_AVAILABLE", "E_SENDER_DOMAIN_NOT_CONFIGURED", "E_EMAIL_SENDING_NOT_READY", "E_SENDER_NOT_VERIFIED", "E_RECIPIENT_PLAN_RESTRICTED", "E_RECIPIENT_NOT_ALLOWED", "E_RECIPIENT_SUPPRESSED", "E_ACCOUNT_SUSPENDED", "E_DAILY_LIMIT_EXCEEDED", "E_RATE_LIMIT_EXCEEDED"]) {
      const { says, next, link } = whyOf(code, "a@studio.example");
      expect(says, code).not.toContain(code);
      expect([next.length > 10, link.url.startsWith("https://dash.cloudflare.com/")], code).toEqual([true, true]);
    }
    expect(whyOf("E_NEW", "a@b.example").says).toContain("E_NEW");
    expect(whyOf("E_NEW", "a@b.example").next).toContain("logs");
    post.fails = () => "E_NEW";
    expect((await desk<TestMail>("/mail/test", "POST", {})).body).toMatchObject({ sent: false, why: { code: "E_NEW" }, now: { mail: { state: "fails", code: "E_NEW" } } });
  });

  it("learns the same whatever came before", () => {
    expect(learn(null, "s", { code: "E_RECIPIENT_SUPPRESSED", ours: false }, 1)).toBeNull();
    expect(learn(null, "s", { code: null, ours: false }, 1)).toEqual({ sender: "s", state: "works", since: 1 });
    expect(learn({ sender: "s", state: "fails", since: 1, code: "E_X" }, "s", { code: "E_DELIVERY_FAILED", ours: true }, 2)).toEqual({ sender: "s", state: "fails", since: 1, code: "E_DELIVERY_FAILED", own: true });
    // A failure of one moment is over with the next mail that goes out, to whomever.
    for (const code of ["E_RATE_LIMIT_EXCEEDED", "E_DAILY_LIMIT_EXCEEDED", "E_INTERNAL_SERVER_ERROR"]) {
      const failed = learn(null, "s", { code, ours: true }, 1);
      expect(failed!.state).toBe("fails");
      expect(learn(failed, "s", { code: null, ours: false }, 2)).toEqual({ sender: "s", state: "works", since: 2 });
    }
  });

  it("stands under what needs the owner until it works or alerts are off", async () => {
    const need = async () => (await desk<OpsOverview>("/overview")).body.needs.find(({ kind }) => kind === "alerts")?.text;
    expect(await need()).toContain("Nobody has tested yet");
    post.fails = () => "E_SENDER_DOMAIN_NOT_CONFIGURED";
    await desk("/mail/test", "POST", {});
    expect(await need()).toContain("Cloudflare doesn't send mail for scoreroost.test yet");
    post.fails = () => undefined;
    await desk("/mail/test", "POST", {});
    expect(await need()).toBeUndefined();
    Object.assign(env, { MAIL_FROM: "" });
    expect(await need()).toContain("no sender address");
    await desk("/settings", "PATCH", { alerts: "off" });
    expect(await need()).toBeUndefined();
  });
});

describe("the first setup", () => {
  const step = async () => (await desk<OpsMail>("/mail")).body.first_setup;
  const go = (first_setup: string) => desk<OpsSettings>("/settings", "PATCH", { first_setup });

  it("goes on where it stopped, and never opens again after the end", async () => {
    expect(await step()).toBe("plan");
    await go("mail");
    expect(await step()).toBe("mail");
    await go("who");
    // Two people finish it at once, and one of them is a step behind.
    await go("done");
    expect((await go("who")).body.first_setup).toBe("done");
    expect(await step()).toBeNull();
    expect((await go("other")).status).toBe(400);
    expect((await env.DB.prepare("SELECT detail FROM ops_audit WHERE what = 'setting.first_setup' ORDER BY id").all<{ detail: string }>()).results.at(-1)!.detail).toBe("first_setup who to done");
  });

  it("does not come up in a copy whose alerts work already, or whose owner turned them off", async () => {
    await desk("/mail/test", "POST", {});
    expect(await step()).toBe("plan"); // Mail works, and no alert ever went out.
    await alert("jobs", "old", DAY, "Old", "x");
    expect(await step()).toBeNull();
    await run("DELETE FROM ops_alert");
    await desk("/settings", "PATCH", { alerts: "off" });
    expect(await step()).toBeNull();
  });

  it("begins with Cloudflare's login in a copy from the deploy button, until that is on", async () => {
    Object.assign(env, { SETUP_PASSWORD: "a made-up password" });
    expect((await desk<OpsMail>("/mail")).body).toMatchObject({ first_setup: "login", steps: ["login", "plan", "mail", "who", ...(LIST.open ? ["list"] : [])] });
    env.SIGN_IN = "cloudflare";
    expect(await step()).toBe("plan");
    env.SIGN_IN = "codes";
    await go("plan"); // Skipped.
    expect(await step()).toBe("plan");
    delete (env as { SETUP_PASSWORD?: string }).SETUP_PASSWORD;
  });

  it("shows a saved step `list` while the list is open, and treats it as done while it is closed", async () => {
    await go("list");
    expect(await step()).toBe(LIST.open ? "list" : null);
  });

  it("keeps the other rows of the table out of the settings", async () => {
    await run("INSERT INTO ops_setting (name, value) VALUES ('alert_to', '{}'), ('mail_state', '{}'), ('guard', '{}')");
    expect(Object.keys(await settings(env.DB))).toEqual(expect.not.arrayContaining(["alert_to", "mail_state", "guard"]));
  });
});

it("answers 404 to whoever is not the owner", async () => {
  await ann.signIn();
  for (const [method, path] of [["GET", "/mail"], ["POST", "/mail/test"], ["POST", "/mail/confirm"], ["DELETE", "/mail/alert-to"], ["DELETE", "/mail/players-from"]]) {
    const res = await ann.open(`/api/ops${path}`, { method, body: method === "POST" ? "{}" : undefined, headers: { Origin: SITE, "Content-Type": "application/json" } });
    expect(res.status, path).toBe(404);
  }
  expect((await worker(`${SITE}/api/ops/mail`)).status).toBe(401);
});
