import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { appObject } from "./app-object";
import { DAY, dateOf, minuteOf } from "./app-object/day";
import { freshSignIn } from "./account";
import { ALERT_RULES, alertRules, alertShape, saveAlertRules } from "./alerts";
import { confirmAlerts, opsMail, ownAddress, shareSender, testMail } from "./alert-mail";
import { type App, APP, US, WORKS, keysOf } from "./apps";
import type { Session } from "./api";
import { loginFor, tellAdded } from "./add-login";
import { barredHash } from "./auth";
import { backupsOf, checkMinute, copyName, fewerBackups, halfRestored, RESTORE_OF, restoreApp } from "./backup";
import { shownAs } from "./changes";
import type { Added, AuditLine, Need, OpsAlerts, OpsApp, OpsAppInfo, OpsApps, OpsAudit, OpsDay, OpsError, OpsErrors, OpsLicense, OpsLimits, OpsOverview, OpsPeople, OpsPerson, OpsPersonInfo, OpsSettings, OpsStudio, OpsStudioInfo, OpsStudios, OpsUsage, OpsUsageDay, TestMail, Waits } from "./contract";
import { PRICE_LIST, READ_ON, type Used, cost } from "./cost";
import { deletePerson, endStudio } from "./deletion";
import { hasModel } from "./clef";
import { ownWords, wordingState } from "./clef-words";
import { type Decision, REFUSALS, decide, deskListings } from "./directory";
import { callOff, endingNow, setLastDay, WORD } from "./ending";
import { meaningOf } from "./faults";
import { ownedBy } from "./gate";
import { offerFromDesk, ownerFromDesk, takeOfferBack } from "./handover";
import { JOBS, type Job, runJob } from "./jobs";
import { hidesName, nameUntil, readLicense, savedLicense } from "./license";
import { LICENSE_KEYS } from "./license-keys";
import { MANY_PLAYERS } from "./license-words";
import { NEW_AGENTS, isFull } from "./limit";
import { loginOf } from "./cloudflare-login";
import { type Room, asLimits, copyOf, copyShape, guards, inThe, judge, limitsOfLevel, mostIn, near, numbersFor, roomOf, saveCopyLimits } from "./guard";
import { FULL, PRODUCTS, type Product } from "./guard-words";
import { nearLimit } from "./limit-mails";
import { canMail, isOwner, notify } from "./mail";
import { mailNow, sendersOf } from "./mail-state";
import { playerMailRow } from "./player-mail";
import { closeOnline, closeStudios } from "./online";
import { personOf } from "./member";
import { countJob } from "./meter";
import { privatePicture, takeDown } from "./pictures";
import { DESK_WAIT_DAYS, exceptionsOf, limitsOf } from "./plans";
import { MONTHS, quietNow } from "./quiet-logins";
import { REASONS } from "./reasons";
import { UNTIL_SOLVED, report } from "./report";
import { emailAddress, uploadWording, webAddress } from "./schemas";
import { SETTINGS, type Setting, settings, uploadWords } from "./settings";
import { read, refuse } from "./wire";
import { mayEnd, waitsNow } from "./waits";
import { backupState, errorHours, jobStates, jumps, nearSize } from "./watch";

/* The verified address of one person opens the desk. There is no admin flag in the database, and no second admin. */

type Desk = { Bindings: Env; Variables: { user: string; session: Session } };
/** Whether this browser is signed in as the owner. */
export async function hasDesk(request: Request) {
  const person = await personOf(request);
  return !!person && isOwner(person.email);
}
/** The owner's desk, under /api/ops. It reads D1, and wakes an app's object only for the page of that app. */
export const ops = new Hono<Desk>();

// The gate comes first. Whoever is signed in and is not the owner gets what an address that does not exist gets. Without a session it is the answer of every page, so that the owner reads that their sign-in ended.
ops.use(async (c, next) => {
  const person = await personOf(c.req.raw);
  if (!person) return c.json({ error: "signed_out", message: "Sign in first." }, 401);
  if (!isOwner(person.email)) return c.json({ error: "not_found" }, 404);
  c.set("user", person.user);
  c.set("session", person.session);
  await next();
});
ops.use(bodyLimit({ maxSize: 4 * 1024, onError: (c) => refuse(c, "too_large") }));

const json = (c: Context) => c.req.json().catch(() => undefined);
const ID = z.string().regex(/^[\w-]{1,64}$/);
/** A name in the path. One with a wrong form finds nothing, like one that does not exist. */
const param = (c: Context, name: string) => ID.safeParse(c.req.param(name)).data ?? "";
const before = z.coerce.number().int().min(0).max(1e13).optional(); // Up to the year 2286.
type UsageRow = { app: string; day: string; events: number; players: number; rows_written: number; refused_json: string } & Used;
const sum = (numbers: number[]) => numbers.reduce((all, n) => all + n, 0);
const reasonsIn = (refused: string | null): Record<string, number> => JSON.parse(refused ?? "{}");

/* ---- Apps, as the desk shows them: today and this month, from the copies in D1. ---- */

type AppRow = Pick<OpsApp, "id" | "name" | "workspace" | "status" | "created"> & { guards: string } &
  Used & Record<"events" | "players" | "month_players" | "events_month" | "requests_month" | "rows_month" | "reads_month" | "busy_month" | "neurons_month", number | null> & { refused_json: string | null };
/** Every app that has a line in `usage_day`, also one that is gone. The table is sorted by the app, so this and a join by the day read only the lines that count, and not those of 760 days. */
const EACH = "WITH RECURSIVE each (id) AS (SELECT min(app) FROM usage_day UNION ALL SELECT (SELECT min(app) FROM usage_day WHERE app > each.id) FROM each WHERE id IS NOT NULL)";

/** How much of what an app may write today is gone, by whichever limit is the lowest. */
const deskPercent = ({ rows, stops }: Room, written: number) => (written >= rows || stops.some(({ who }) => who === "all") ? 100 : rows === Infinity ? null : Math.floor((written / rows) * 100));

async function appsNow(db: D1Database, now: number, where = "", ...values: string[]) {
  const { results } = await db
    .prepare(
      `SELECT app.id, app.name, app.workspace, app.status, app.created, ${guards()}, today.events, today.players, today.refused_json, today.rows_written, today.rows_read, today.requests, today.busy_ms, today.neurons,
         (SELECT storage FROM usage_day WHERE usage_day.app = app.id ORDER BY day DESC LIMIT 1) AS storage, month.month_players, events_month, requests_month, rows_month, reads_month, busy_month, neurons_month
       FROM app
       LEFT JOIN usage_day AS today ON today.app = app.id AND today.day = ?1
       LEFT JOIN (SELECT a.id AS app, sum(month_players) AS month_players, sum(events) AS events_month, sum(requests) AS requests_month, sum(rows_written) AS rows_month, sum(rows_read) AS reads_month, sum(busy_ms) AS busy_month, sum(neurons) AS neurons_month
         FROM app a CROSS JOIN usage_day u ON u.app = a.id AND u.day >= ?2 GROUP BY a.id) AS month ON month.app = app.id
       ${where} ORDER BY app.created DESC`,
    )
    .bind(dateOf(now), `${dateOf(now).slice(0, 7)}-01`, ...values)
    .all<AppRow>();
  return results.map((row) => {
    const [rows, storage] = [row.rows_written ?? 0, row.storage ?? 0];
    const app: OpsApp = {
      id: row.id,
      name: row.name,
      workspace: row.workspace,
      status: row.status,
      used: deskPercent(roomOf(row.guards), rows),
      created: row.created,
      events: row.events ?? 0,
      players: row.players ?? 0,
      refused: sum(Object.values(reasonsIn(row.refused_json))),
      rows,
      storage,
      month_players: row.month_players ?? 0,
      cost: cost(row),
    };
    const month = { events_month: row.events_month ?? 0, requests_month: row.requests_month ?? 0, rows_month: row.rows_month ?? 0 };
    // Storage is priced by the month, so for the days of this month so far, at its size now.
    return { app, month: { ...month, cost_month: cost({ rows_written: row.rows_month, rows_read: row.reads_month, requests: row.requests_month, busy_ms: row.busy_month, neurons: row.neurons_month, storage }, new Date(now).getUTCDate()) } };
  });
}

/** The app of any workspace: this is the owner's desk. One that is being deleted can only be looked at. */
const appNamed = (db: D1Database, id: string) =>
  db.prepare(`SELECT ${APP} FROM app WHERE id = ?`).bind(id).first<Omit<App, "status"> & { status: OpsApp["status"] }>();
const appToChange = async (db: D1Database, id: string) => {
  const app = await appNamed(db, id);
  return app && app.status !== "deleting" ? (app as App) : null;
};

/* ---- People ---- */

const OWNED = ownedBy("user.id");
const PEOPLE = `SELECT id AS user, email, createdAt, emailVerified = 0 AS waits,
  ifnull((${OWNED} ORDER BY created, workspace LIMIT 1), '') AS workspace,
  EXISTS (SELECT 1 FROM frozen_person WHERE frozen_person.user = user.id) AS frozen,
  (SELECT count(*) FROM app WHERE status <> 'deleting' AND test_of IS NULL AND workspace IN (${OWNED})) AS apps,
  (SELECT count(*) FROM oauthConsent WHERE userId = user.id) + (SELECT count(*) FROM agent_key WHERE agent_key.user = user.id AND ends > unixepoch() * 1000) AS agents,
  (SELECT max(createdAt) FROM session WHERE userId = user.id) AS signed_in,
  (SELECT max(createdAt) FROM oauthAccessToken WHERE userId = user.id) AS agent_seen,
  (SELECT max(last_used) FROM agent_key WHERE agent_key.user = user.id) AS key_seen,
  (SELECT max(time) FROM trail WHERE workspace IN (SELECT workspace FROM member WHERE member.user = user.id UNION ALL SELECT user.id) AND who = user.id) AS changed
  FROM user`;

type PersonRow = Pick<OpsPerson, "user" | "email" | "workspace" | "apps" | "agents"> & { createdAt: string; frozen: number; waits: number; signed_in: string | null; agent_seen: string | null; key_seen: number | null; changed: number | null };
const person = ({ createdAt, frozen, waits, signed_in, agent_seen, key_seen, changed, ...row }: PersonRow): OpsPerson => ({
  ...row,
  created: Date.parse(createdAt),
  frozen: !!frozen,
  waits: !!waits,
  // Sessions and tokens leave when they expire, so this can be older than the truth, or empty.
  last_seen: Math.max(changed ?? 0, key_seen ?? 0, ...[signed_in, agent_seen].map((time) => (time ? Date.parse(time) : 0))) || null,
});
const personNamed = async (c: Context<Desk>) => {
  const row = await c.env.DB.prepare(`${PEOPLE} WHERE id = ?`).bind(param(c, "user")).first<PersonRow>();
  return row && person(row);
};

/* ---- The audit: what the owner did, and what developers and their agents changed, in one list by time. ---- */

const LINES = 100;
/** Sign-ins stand on the page of their person only, or they would fill the list of everybody. `me`: the user id of whoever reads. */
async function auditLines(db: D1Database, me: string, asked: { before?: number; app?: string; workspaces?: string[]; by?: AuditLine["by"] }) {
  // Lines of the same millisecond stay on one page, so that the cursor skips none.
  const { results } = await db
    .prepare(
      `WITH asked AS (SELECT value FROM json_each(?3)), every AS (
         SELECT time, iif(what = 'person.left', 'developer', 'owner') AS "by", NULL AS who, what, target, detail FROM ops_audit
         WHERE time < ?1 AND (?2 IS NULL OR target = ?2)
           AND (?3 IS NULL OR target IN (SELECT value FROM asked) OR target IN (SELECT id FROM app WHERE workspace IN (SELECT value FROM asked)) OR target IN (SELECT user FROM member WHERE workspace IN (SELECT value FROM asked) AND role = 'owner'))
         UNION ALL
         SELECT time, iif(who = '${US}', who, iif(who GLOB 'key:*', 'key', iif(via IS NULL, 'developer', 'agent'))), who, what, ifnull(app, workspace), via FROM trail
         WHERE time < ?1 AND (?2 IS NULL OR app = ?2) AND (?3 IS NULL OR workspace IN (SELECT value FROM asked)) AND (?3 IS NOT NULL OR what <> 'session.start')
       ), lines AS (SELECT * FROM every WHERE ?4 IS NULL OR "by" = ?4)
       SELECT *, EXISTS (SELECT 1 FROM workspace WHERE id = target) AS studio,
         ifnull((SELECT name FROM app WHERE id = target), (SELECT name FROM workspace WHERE id = target)) AS name FROM lines WHERE time >= ifnull((SELECT time FROM lines ORDER BY time DESC LIMIT 1 OFFSET ${LINES - 1}), 0) ORDER BY time DESC`,
    )
    .bind(asked.before ?? Number.MAX_SAFE_INTEGER, asked.app ?? null, asked.workspaces ? JSON.stringify(asked.workspaces) : null, asked.by ?? null)
    .all<Omit<AuditLine, "you">>();
  return { lines: results.map((line) => ({ ...line, you: line.who === me, what: shownAs(line.what) })), next: results.length >= LINES ? results.at(-1)!.time : null } satisfies OpsAudit;
}

/** One line for what the owner did. `detail` has the old and the new value. */
const audit = (db: D1Database, what: string, target: string | null, detail: string) =>
  db.prepare("INSERT INTO ops_audit (what, target, detail, time) VALUES (?, ?, ?, ?)").bind(what, target, detail, Date.now());

/* ---- Overview ---- */

async function daysOf(db: D1Database, now: number, count: number): Promise<OpsDay[]> {
  const dates = Array.from({ length: count }, (_, i) => dateOf(now - (count - 1 - i) * DAY));
  const [used, joined, failed] = await Promise.all([
    db
      .prepare(`${EACH} SELECT u.* FROM each CROSS JOIN usage_day u ON u.app = each.id AND u.day >= ?`)
      .bind(dates[0])
      .all<UsageRow>(),
    db.prepare("SELECT substr(createdAt, 1, 10) AS day, count(*) AS n FROM user WHERE createdAt >= ? GROUP BY 1").bind(dates[0]).all<{ day: string; n: number }>(),
    db.prepare("SELECT substr(hour, 1, 10) AS day, sum(times) AS times FROM ops_error_hour WHERE hour >= ? GROUP BY 1").bind(dates[0]).all<{ day: string; times: number }>(),
  ]);
  return dates.map((day) => {
    const apps = used.results.filter((line) => line.day === day);
    return {
      day,
      sign_ups: joined.results.find((line) => line.day === day)?.n ?? 0,
      apps: apps.filter(({ events }) => events).length,
      events: sum(apps.map(({ events }) => events)),
      players: sum(apps.map(({ players }) => players)),
      refused: sum(apps.flatMap(({ refused_json }) => Object.values(reasonsIn(refused_json)))),
      rows: sum(apps.map(({ rows_written }) => rows_written)),
      errors: failed.results.find((line) => line.day === day)?.times ?? 0,
      // An app without a line that day adds no storage.
      cost: sum(apps.map((line) => cost(line))),
    };
  });
}

const WAITS: Record<Waits, string> = {
  back: "came back without its owner. Make somebody its owner.",
  played: "should be deleted by now, and is still played.",
  alone: "has no owner and no admin, so nobody gets our warnings.",
};

/** What needs the owner, the worst first. Nothing to say is an empty list. */
async function needs(env: Env, now: number): Promise<Need[]> {
  const [errors, limits, jobs, backup, { alerts }, listings, agentsFull, studios, large, jumped, mail, { rules }] = await Promise.all([
    env.DB.prepare("SELECT cause, place, name, message, times, first FROM ops_error WHERE solved IS NULL ORDER BY last DESC LIMIT 20").all<Pick<OpsError, "cause" | "place" | "name" | "message" | "times" | "first">>(),
    near(env.DB, now),
    jobStates(env.DB, now),
    backupState(env.DB, now),
    settings(env.DB),
    env.DB.prepare("SELECT count(*) AS waiting, min(changed) AS since FROM listing WHERE state = 'waiting' AND proved IS NOT NULL").first<{ waiting: number; since: number | null }>(),
    isFull(NEW_AGENTS.name, NEW_AGENTS.most),
    // `since`: the end of its time, or the last line about it.
    env.DB.prepare(`SELECT id, name, waits, iif(waits = 'played', state_until, ifnull((SELECT max(time) FROM trail WHERE workspace = s.id), created)) AS since FROM (SELECT w.*, ${waitsNow(now)} AS waits FROM workspace w) s WHERE waits IS NOT NULL ORDER BY since LIMIT 20`)
      .all<{ id: string; name: string; waits: Waits; since: number }>(),
    nearSize(env.DB, now),
    jumps(env.DB, now),
    mailNow(env),
    alertRules(env.DB),
  ]);
  const byMail = Object.values(rules.kinds).some((way) => way !== "desk"); // Who wants no mail needs none that works.
  // The limits of the copy only. A studio looks after its own.
  const budgets = limits.filter(({ level }) => level === "copy");
  const spent = ({ percent }: (typeof budgets)[number]) => percent >= FULL;
  const budget = (one: (typeof budgets)[number]): Need => ({ kind: "budget", text: `${nearLimit(one)}.`, to: "/ops/limits", since: Date.parse(dateOf(now)) });
  const job = ({ job, last, late }: (typeof jobs)[number]): Need => ({
    kind: "job",
    text: late ? `The job ${job} did not run in 26 hours.` : `The job ${job} failed.`,
    to: "/ops/errors/jobs",
    since: last ?? now,
    act: job,
  });
  return [
    ...errors.results.map(({ cause, place, name, message, times, first }): Need => ({ kind: "error", text: `${meaningOf({ place, message }).says} It happened ${times === 1 ? "once" : `${times} times`}${name ? ` (${name})` : ""}.`, to: "/ops/errors", since: first, act: cause })),
    ...budgets.filter(spent).map(budget),
    ...large.map(({ id, name, says }): Need => ({ kind: "size", text: `${name} stores ${says}. A full app refuses scores.`, to: `/ops/apps/${id}`, since: Date.parse(dateOf(now)) })),
    ...jumped.map(({ app, name, rows }): Need => ({ kind: "jump", text: `${name} wrote ${rows.toLocaleString("en-US")} rows today, far more than on its usual day.`, to: `/ops/apps/${app}`, since: Date.parse(dateOf(now)) })),
    ...(backup.old ? [{ kind: "backup", text: backup.last ? "The newest backup is older than 26 hours." : "There is no backup yet.", to: "/ops/errors/jobs", since: backup.since, act: "backup" } satisfies Need] : []),
    ...jobs.filter(({ failed, late }) => failed && !late).map(job),
    ...jobs.filter(({ late }) => late).map(job),
    ...studios.results.map(({ id, name, waits, since }): Need => ({ kind: "studio", text: `The studio ${name} ${WAITS[waits]}`, to: `/ops/studios/${id}`, since })),
    ...(listings?.waiting ? [{ kind: "listing", text: listings.waiting === 1 ? "1 game waits for your answer on the public game list." : `${listings.waiting} games wait for your answer on the public game list.`, to: "/ops/directory", since: listings.since! } satisfies Need] : []),
    ...(agentsFull ? [{ kind: "agents", text: "Too many new agents connected today. The next ones wait until midnight UTC.", to: "/ops/settings/switches", since: Date.parse(dateOf(now)) } satisfies Need] : []),
    ...(alerts === "on" && byMail && mail.state !== "works" ? [{ kind: "alerts", text: mail.state === "no_sender" ? "No warning mail can reach you. The copy has no sender address for email." : mail.state === "fails" ? `Warning mails may not reach you. ${mail.says}` : mail.says, to: "/ops/settings/mail", since: mail.since ?? now } satisfies Need] : []),
    ...budgets.filter((one) => !spent(one)).map(budget),
  ];
}

ops.get("/overview", async (c) => {
  const asked = read(c, z.strictObject({ days: z.coerce.number().int().min(1).max(90).default(30) }), c.req.query());
  if ("no" in asked) return asked.no;
  const now = Date.now();
  const [list, days, many_players, totals] = await Promise.all([
    needs(c.env, now),
    daysOf(c.env.DB, now, asked.ok.days),
    manyPlayers(c.env.DB, now),
    c.env.DB.prepare("SELECT (SELECT count(*) FROM app WHERE status <> 'deleting' AND test_of IS NULL) AS apps, (SELECT count(*) FROM user) AS people").first<{ apps: number; people: number }>(),
  ]);
  return c.json({ needs: list, today: days.at(-1)!, days, many_players, ...totals! } satisfies OpsOverview);
});

/* ---- Developers ---- */

const PAGE = 50;
/** The newest first. `find`: part of the email, without case, or the whole user id. instr() takes % and _ as they are. */
async function peopleFrom(db: D1Database, before = 1e13, find = ""): Promise<OpsPeople> {
  // Better Auth writes a date as a text.
  const { results } = await db.prepare(`${PEOPLE} WHERE createdAt < ?1 AND (?2 = '' OR instr(lower(email), lower(?2)) OR id = ?2) ORDER BY createdAt DESC LIMIT ${PAGE}`)
    .bind(new Date(before).toISOString(), find)
    .all<PersonRow>();
  const people = results.map(person);
  return { people, next: people.length === PAGE ? people.at(-1)!.created : null };
}
ops.get("/people", async (c) => {
  const asked = read(c, z.strictObject({ before }), c.req.query());
  return "no" in asked ? asked.no : c.json(await peopleFrom(c.env.DB, asked.ok.before));
});
/** A POST, so that no address holds what was typed, which can be an email. It changes nothing. */
ops.post("/people/find", async (c) => {
  const asked = read(c, z.strictObject({ before, find: z.string().trim().min(1).max(254) }), await json(c));
  return "no" in asked ? asked.no : c.json(await peopleFrom(c.env.DB, asked.ok.before, asked.ok.find));
});

/** Lets a person into the copy, without a studio: they make their own. Into a studio, its owner or an admin adds them under People. */
ops.post("/people", async (c) => {
  const asked = read(c, z.strictObject({ email: emailAddress }), await json(c));
  if ("no" in asked) return asked.no;
  const by = { user: c.var.user, email: c.env.OPS_ROOT_EMAIL.trim() };
  const login = await loginFor(c.env, by, asked.ok.email);
  if (typeof login === "string") return refuse(c, login);
  if (!login.made) return refuse(c, "has_login");
  await audit(c.env.DB, "person.add", login.user, "none to account").run();
  return c.json({ sent: await tellAdded(c.env, by, asked.ok.email, "copy") } satisfies Added);
});

ops.get("/people/:user", async (c) => {
  const found = await personNamed(c);
  if (!found) return refuse(c, "no_person");
  const { results } = await c.env.DB.prepare("SELECT w.id, w.name, w.state, w.frozen, m.role FROM member m JOIN workspace w ON w.id = m.workspace WHERE m.user = ? ORDER BY m.role <> 'owner', m.created, w.id")
    .bind(found.user)
    .all<Omit<OpsPersonInfo["studios"][number], "frozen"> & { frozen: number | null }>();
  const studios = results.map((one) => ({ ...one, frozen: one.frozen !== null }));
  const [apps, { lines }] = await Promise.all([
    appsNow(c.env.DB, Date.now(), `WHERE app.workspace IN (${ownedBy("?3")})`, found.user),
    // A line about the account itself has the id of the person in the place of a studio.
    auditLines(c.env.DB, c.var.user, { workspaces: [found.user, ...studios.filter(({ role }) => role === "owner").map(({ id }) => id)] }),
  ]);
  return c.json({ ...found, you: isOwner(found.email), studios, list: apps.map(({ app }) => app), trail: lines } satisfies OpsPersonInfo);
});

ops.post("/people/:user/freeze", async (c) => {
  const asked = read(c, z.strictObject({ frozen: z.boolean() }), await json(c));
  if ("no" in asked) return asked.no;
  const found = await personNamed(c);
  if (!found) return refuse(c, "no_person");
  const { user, email } = found;
  const { frozen } = asked.ok;
  // It would stop their own studios and games, and end their agents.
  if (frozen && isOwner(email)) return refuse(c, "own_login");
  const now = Date.now();
  const bar = barredHash(email);
  // The moment of the freeze stands on the person and on each studio that it stopped, so that lifting it opens those and no other.
  const since = "(SELECT created FROM frozen_person WHERE user = ?1)";
  await c.env.DB.batch([
    // Before the change, in the same batch, so that the old value is the true one.
    c.env.DB
      .prepare(`INSERT INTO ops_audit (what, target, detail, time) SELECT 'person.freeze', ?1, 'frozen ' || iif(EXISTS (SELECT 1 FROM frozen_person WHERE user = ?1), 'yes', 'no') || ' to ' || ?2, ?3`)
      .bind(user, frozen ? "yes" : "no", now),
    ...(frozen
      ? [
          c.env.DB.prepare("INSERT INTO frozen_person (user, created) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(user, now),
          c.env.DB.prepare(`UPDATE workspace SET frozen = ${since} WHERE frozen IS NULL AND id IN (${ownedBy("?1")})`).bind(user),
          // No second account on the same inbox, as long as the freeze lasts. The deletion of the account gives the bar its end.
          c.env.DB.prepare("INSERT OR REPLACE INTO barred (hash, until) VALUES (?, ?)").bind(bar, Number.MAX_SAFE_INTEGER),
        ]
      : [
          c.env.DB.prepare(`UPDATE workspace SET frozen = NULL WHERE frozen = ${since} AND id IN (${ownedBy("?1")})`).bind(user),
          c.env.DB.prepare("DELETE FROM frozen_person WHERE user = ?").bind(user),
          c.env.DB.prepare("DELETE FROM barred WHERE hash = ?").bind(bar),
        ]),
  ]);
  if (frozen) await closeStudios(c.env, ownedBy("?"), user);
  return c.json({ frozen });
});

ops.post("/people/:user/sign-out", async (c) => {
  const found = await personNamed(c);
  if (!found) return refuse(c, "no_person");
  const [, ended] = await c.env.DB.batch([
    c.env.DB
      .prepare("INSERT INTO ops_audit (what, target, detail, time) SELECT 'person.sign_out', ?1, 'sessions ' || count(*) || ' to 0', ?2 FROM session WHERE userId = ?1")
      .bind(found.user, Date.now()),
    c.env.DB.prepare("DELETE FROM session WHERE userId = ?").bind(found.user),
  ]);
  return c.json({ ended: ended!.meta.changes });
});

ops.delete("/people/:user", freshSignIn, async (c) => {
  const asked = read(c, z.strictObject({ email: z.string().max(320) }), await json(c));
  if ("no" in asked) return asked.no;
  const found = await personNamed(c);
  if (!found) return refuse(c, "no_person");
  // They delete their own account under Account (account.ts).
  if (isOwner(found.email)) return refuse(c, "own_login");
  if (asked.ok.email.trim().toLowerCase() !== found.email.toLowerCase()) return refuse(c, "confirm_mismatch");
  // Written first: a deletion that stops half way still shows that it was asked for. The line names the id, never the address.
  await audit(c.env.DB, "person.delete", found.user, "account to deleted").run();
  await countJob(c.env, (env) => deletePerson(env, found.user));
  c.executionCtx.waitUntil(notify(c.env, { email: found.email }, "deleted"));
  return c.json({ deleted: true });
});

/* ---- Studios ---- */

/** One line of the list, by `now`. ?1 is today. */
const studiosOf = (now: number) => `SELECT w.id, w.name, w.created, w.state, w.state_until, w.frozen, w.warned, w.limits_json, w.logo,
  ${waitsNow(now)} AS waits, ${mayEnd(now)} AS may_end,
  (SELECT u.email FROM member m JOIN user u ON u.id = m.user WHERE m.workspace = w.id AND m.role = 'owner') AS owner,
  (SELECT f.created FROM member m JOIN frozen_person f ON f.user = m.user WHERE m.workspace = w.id AND m.role = 'owner') AS owner_frozen,
  (SELECT count(*) FROM app WHERE workspace = w.id AND status <> 'deleting' AND test_of IS NULL) AS apps,
  (SELECT count(*) FROM member WHERE workspace = w.id) AS people,
  (SELECT ifnull(sum(events), 0) FROM usage_day WHERE day = ?1 AND app IN (SELECT id FROM app WHERE workspace = w.id)) AS events
  FROM workspace w`;
type StudioRow = Omit<OpsStudio, "frozen"> & Pick<OpsStudioInfo, "warned"> & { frozen: number | null; may_end: number; owner_frozen: number | null; limits_json: string | null; logo: string | null };
const studio = ({ id, name, created, state, state_until, frozen, owner, apps, people, events, waits }: StudioRow): OpsStudio => ({ id, name, created, state, state_until, frozen: frozen !== null, owner, apps, people, events, waits });
const studioNamed = (c: Context<Desk>, now = Date.now()) => c.env.DB.prepare(`${studiosOf(now)} WHERE w.id = ?2`).bind(dateOf(now), param(c, "workspace")).first<StudioRow>();
/** One that is being deleted can only be looked at. */
const studioToChange = async (c: Context<Desk>) => {
  const found = await studioNamed(c);
  return found && found.state !== "deleting" ? found : null;
};

ops.get("/studios", async (c) => {
  const asked = read(c, z.strictObject({ before, needs: z.literal("1").optional() }), c.req.query());
  if ("no" in asked) return asked.no;
  const now = Date.now();
  const { results } = await c.env.DB.prepare(`SELECT * FROM (${studiosOf(now)} WHERE w.created < ?2) ${asked.ok.needs ? "WHERE waits IS NOT NULL" : ""} ORDER BY created DESC, id LIMIT ${PAGE}`)
    .bind(dateOf(now), asked.ok.before ?? 1e13)
    .all<StudioRow>();
  return c.json({ studios: results.map(studio), next: results.length === PAGE ? results.at(-1)!.created : null } satisfies OpsStudios);
});

ops.get("/studios/:workspace", async (c) => {
  const db = c.env.DB;
  const now = Date.now();
  const found = await studioNamed(c, now);
  if (!found) return refuse(c, "studio_gone");
  const { id, frozen, owner_frozen, limits_json, warned, may_end } = found;
  const own = exceptionsOf(limits_json);
  const [offer, members, apps, pictures, copyKeys, { lines }, copy, mail, senders] = await Promise.all([
    db.prepare("SELECT receiver, maker, created, expires FROM handover WHERE workspace = ? AND expires > ?").bind(id, now).first<{ receiver: string; maker: string | null; created: number; expires: number }>(),
    db
      .prepare("SELECT u.id AS user, u.email, m.role, m.created, EXISTS (SELECT 1 FROM frozen_person WHERE user = u.id) AS frozen FROM member m JOIN user u ON u.id = m.user WHERE m.workspace = ? ORDER BY m.role <> 'owner', m.role <> 'admin', m.created, u.id")
      .bind(id)
      .all<Omit<OpsStudioInfo["members"][number], "frozen"> & { frozen: number }>(),
    appsNow(db, now, "WHERE app.workspace = ?3", id),
    db
      .prepare("SELECT p.id, p.app, p.kind, ifnull(a.name, w.name) AS name, iif(p.kind <> 'logo', p.unused IS NULL, p.id IS iif(p.app IS NULL, w.logo, a.logo)) AS shown FROM picture p JOIN workspace w ON w.id = p.workspace LEFT JOIN app a ON a.id = p.app WHERE p.workspace = ? ORDER BY p.app IS NOT NULL, p.created DESC")
      .bind(id)
      .all<Omit<OpsStudioInfo["pictures"][number], "shown"> & { shown: number }>(),
    db.prepare("SELECT count(*) AS live, max(last_used) AS last_used FROM copy_key WHERE workspace = ? AND revoked IS NULL").bind(id).first<OpsStudioInfo["copy_keys"]>(),
    auditLines(db, c.var.user, { workspaces: [id] }),
    db.prepare("SELECT value FROM ops_setting WHERE name = 'limits'").first<string>("value"),
    playerMailRow(db, id),
    sendersOf(c.env),
  ]);
  const { plan } = copyOf(copy);
  return c.json({
    ...studio(found),
    stopped: frozen === null ? null : frozen === owner_frozen ? "owner" : "itself",
    may_end: !!may_end,
    warned,
    player_mail: !!mail?.player_mail,
    player_mail_free: isOwner(mail?.owner ?? ""),
    player_mail_from: senders.players && senders.players !== senders.from ? "own" : senders.from ? "shared" : "none",
    gives: limitsOf({ ...found, limits_json: null }),
    own: { apps: own.apps ?? null, most: Object.fromEntries(Object.entries(mostIn(limits_json)).map(([product, limit]) => [product, inThe(limit, PRODUCTS[product as Product].per[plan])])) },
    plan,
    wait_days: DESK_WAIT_DAYS,
    offer: offer && { receiver: offer.receiver, desk: offer.maker === null, from: offer.created + (offer.maker === null ? DESK_WAIT_DAYS * DAY : 0), until: offer.expires },
    members: members.results.map((one) => ({ ...one, frozen: !!one.frozen })),
    list: apps.map(({ app }) => app),
    pictures: pictures.results.map((one) => ({ ...one, shown: !!one.shown })),
    copy_keys: copyKeys!,
    trail: lines,
  } satisfies OpsStudioInfo);
});

/** Whether a studio of somebody else may send codes to its players. The mails go out from the domain of this copy, so its owner answers for them. */
ops.put("/studios/:workspace/player-mail", async (c) => {
  const asked = read(c, z.strictObject({ on: z.boolean() }), await json(c));
  if ("no" in asked) return asked.no;
  const [on, id] = [Number(asked.ok.on), param(c, "workspace")];
  if (!(await studioToChange(c))) return refuse(c, "studio_gone");
  const which = "id = ? AND state <> 'deleting' AND player_mail <> ?";
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO ops_audit (what, target, detail, time) SELECT 'workspace.player_mail', id, ?, ? FROM workspace WHERE ${which}`).bind(on ? "codes to players on" : "codes to players off", Date.now(), id, on),
    c.env.DB.prepare(`UPDATE workspace SET player_mail = ? WHERE ${which}`).bind(on, id, on),
  ]);
  return c.json({ on: asked.ok.on });
});

/** What this studio may have in place of what every studio has: how many apps, which touches none that exists, and the most that it may use of each product. A number of its own that is higher then counts for nothing. */
ops.put("/studios/:workspace/limits", async (c) => {
  const asked = read(c, z.strictObject({ apps: z.int().min(0).max(1000).nullable(), most: numbersFor("studio") }), await json(c));
  if ("no" in asked) return asked.no;
  const { apps, most } = asked.ok;
  const { plan } = copyOf(await c.env.DB.prepare("SELECT value FROM ops_setting WHERE name = 'limits'").first<string>("value"));
  const own = apps === null && !Object.keys(most).length ? null : JSON.stringify({ apps: apps ?? undefined, most: asLimits(most, plan) });
  const which = "FROM workspace WHERE id = ? AND state <> 'deleting'";
  const [, changed] = await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO ops_audit (what, target, detail, time) SELECT 'workspace.limits', id, 'limits ' || ifnull(limits_json, 'none') || ' to ' || ?, ? ${which}`).bind(own ?? "none", Date.now(), param(c, "workspace")),
    c.env.DB.prepare("UPDATE workspace SET limits_json = ? WHERE id = ? AND state <> 'deleting'").bind(own, param(c, "workspace")),
  ]);
  if (!changed!.meta.changes) return refuse(c, "studio_gone");
  await judge(c.env.DB);
  return c.json({ apps, most });
});

/**
 * Stops this studio alone. A studio that stopped with its owner has the moment of that freeze, and one that we stopped alone has another one.
 * So the end of the owner's freeze opens only the first kind. And a studio of an owner who is frozen does not open here: it goes over to the owner's freeze.
 */
ops.post("/studios/:workspace/freeze", async (c) => {
  const asked = read(c, z.strictObject({ frozen: z.boolean() }), await json(c));
  if ("no" in asked) return asked.no;
  const found = await studioToChange(c);
  if (!found) return refuse(c, "studio_gone");
  const now = Date.now();
  const owners = "(SELECT f.created FROM member m JOIN frozen_person f ON f.user = m.user WHERE m.workspace = workspace.id AND m.role = 'owner')";
  const next = asked.ok.frozen ? `iif(frozen IS NULL OR frozen IS ${owners}, ?1 + (?1 IS ${owners}), frozen)` : owners;
  const words = (moment: string) => `CASE WHEN ${moment} IS NULL THEN 'no' WHEN ${moment} IS ${owners} THEN 'with its owner' ELSE 'yes' END`;
  const [, , after] = await c.env.DB.batch<{ frozen: number | null }>([
    c.env.DB.prepare(`INSERT INTO ops_audit (what, target, detail, time) SELECT 'workspace.freeze', id, 'frozen ' || ${words("frozen")} || ' to ' || ${words(`(${next})`)}, ?1 FROM workspace WHERE id = ?2`).bind(now, found.id),
    c.env.DB.prepare(`UPDATE workspace SET frozen = ${next} WHERE id = ?2`).bind(now, found.id),
    c.env.DB.prepare("SELECT frozen FROM workspace WHERE id = ?").bind(found.id),
  ]);
  if (after!.results[0]?.frozen != null) await closeStudios(c.env, "?", found.id);
  return c.json({ frozen: after!.results[0]?.frozen != null }); // Also true when it was asked to open, and its owner is frozen.
});

ops.post("/studios/:workspace/offer", freshSignIn, async (c) => {
  const asked = read(c, z.strictObject({ receiver: ID }), await json(c));
  if ("no" in asked) return asked.no;
  const found = await studioToChange(c);
  if (!found) return refuse(c, "studio_gone");
  const why = await offerFromDesk(c.env, found.id, asked.ok.receiver);
  return why ? refuse(c, why) : c.json({ offered: true });
});
ops.delete("/studios/:workspace/offer", async (c) => ((await takeOfferBack(c.env.DB, param(c, "workspace"))) ? c.json({ stopped: true }) : refuse(c, "no_desk_offer")));

/** For a studio without an owner: one of its people by the id, or somebody by the address. */
ops.post("/studios/:workspace/owner", freshSignIn, async (c) => {
  const asked = read(c, z.union([z.strictObject({ user: ID }), z.strictObject({ email: z.string().trim().max(320) })]), await json(c));
  if ("no" in asked) return asked.no;
  const found = await studioToChange(c);
  if (!found) return refuse(c, "studio_gone");
  const [where, value] = "user" in asked.ok ? ["id = ?1 AND id IN (SELECT user FROM member WHERE workspace = ?2)", asked.ok.user] : ["lower(email) = lower(?1) AND ?2 <> ''", asked.ok.email];
  const person = await c.env.DB.prepare(`SELECT id AS user, email FROM user WHERE ${where}`).bind(value, found.id).first<{ user: string; email: string }>();
  if (!person) return refuse(c, "no_person");
  const why = await ownerFromDesk(c.env, found.id, person);
  return why ? refuse(c, why) : c.json({ user: person.user });
});

ops.delete("/studios/:workspace/pictures/:picture", async (c) => {
  const found = await studioToChange(c);
  if (!found) return refuse(c, "studio_gone");
  const db = c.env.DB;
  const picture = await db.prepare("SELECT id, app, kind FROM picture WHERE id = ? AND workspace = ?").bind(param(c, "picture"), found.id).first<{ id: string; app: string | null; kind: string }>();
  if (!picture) return refuse(c, "no_picture");
  // Written first, as for a deletion: one that stops half way still shows that it was asked for.
  await audit(db, "picture.take_down", picture.app ?? found.id, `${picture.kind} ${picture.id} to none`).run();
  await takeDown(c.env, picture.id);
  const admins = db.prepare("SELECT u.email FROM member m JOIN user u ON u.id = m.user WHERE m.workspace = ? AND m.role = 'admin'").bind(found.id);
  const readers = found.owner ? [found.owner] : (await admins.all<{ email: string }>()).results.map(({ email }) => email);
  const told = await Promise.all(readers.map((email) => notify(c.env, { email }, picture.kind === "logo" ? "logo_down" : "picture_down", { studio: found.name })));
  return c.json({ mailed: told.includes(true) });
});

ops.delete("/studios/:workspace", freshSignIn, async (c) => {
  const asked = read(c, z.strictObject({ name: z.string().max(100) }), await json(c));
  if ("no" in asked) return asked.no;
  const found = await studioToChange(c);
  if (!found) return refuse(c, "studio_gone");
  if (asked.ok.name !== found.name) return refuse(c, "confirm_mismatch");
  return (await countJob(c.env, (env) => endStudio(env, found.id, null))) ? c.json({ deleted: true }) : refuse(c, "studio_not_waiting");
});

/* ---- Apps ---- */

/** `key`: the start of a secret or a public key, also of a stopped one. The desk cuts a secret key to its prefix before it asks, and no key is longer than a public one. */
ops.get("/apps", async (c) => {
  const asked = read(c, z.strictObject({ key: z.string().min(1).max(38).optional() }), c.req.query());
  if ("no" in asked) return asked.no;
  const { key } = asked.ok;
  const where = "WHERE app.id IN (SELECT app FROM api_key WHERE instr(prefix, ?3) = 1 UNION SELECT app FROM public_key WHERE instr(key, ?3) = 1)";
  const apps = await appsNow(c.env.DB, Date.now(), ...(key === undefined ? [] : [where, key]));
  return c.json({ apps: apps.map(({ app }) => app) } satisfies OpsApps);
});

type Live = OpsAppInfo["live"];
/** The one question that wakes an app. An app that cannot answer must not close its own page: that is when the owner needs it. */
async function liveOf(env: Env, app: App): Promise<Live> {
  try {
    return await appObject(env, app).pulse();
  } catch (error) {
    const { name, message } = error as Error;
    report({ event: "desk_failed", route: "/api/ops/apps/:app", app: app.id, name, message });
    return null;
  }
}

ops.get("/apps/:app", async (c) => {
  const db = c.env.DB;
  const app = await appNamed(db, param(c, "app"));
  if (!app) return refuse(c, "no_app");
  const now = Date.now();
  const [[line], owner, keys, used, live, backups, { lines }] = await Promise.all([
    appsNow(db, now, "WHERE app.id = ?3", app.id),
    db.prepare("SELECT user FROM member WHERE workspace = ? AND role = 'owner'").bind(app.workspace).first<string>("user"),
    keysOf(db, app as App),
    db
      .prepare("SELECT * FROM usage_day WHERE app = ? AND day > ? ORDER BY day")
      .bind(app.id, dateOf(now - 30 * DAY))
      .all<UsageRow>(),
    // Asking an app that is being deleted would build its tables again.
    app.status === "deleting" ? null : liveOf(c.env, app as App),
    backupsOf(c.env, app.id),
    auditLines(db, c.var.user, { app: app.id }),
  ]);
  return c.json({
    ...line!.app,
    user: owner ?? "",
    keys,
    days: used.results.map((line) => {
      const { day, events, players, rows_written: rows } = line;
      const reasons = reasonsIn(line.refused_json);
      return { day, events, players, refused: sum(Object.values(reasons)), rows, cost: cost(line), reasons };
    }),
    live,
    backups,
    trail: lines,
  } satisfies OpsAppInfo);
});

ops.patch("/apps/:app", async (c) => {
  const asked = read(c, z.strictObject({ status: z.enum(["live", "suspended"]) }), await json(c));
  if ("no" in asked) return asked.no;
  const app = await appToChange(c.env.DB, param(c, "app"));
  if (!app) return refuse(c, "no_app");
  // Its timers wait for the end of the restore, so it would run without prizes and messages, and with half of its data.
  if (asked.ok.status === "live") {
    // Its test app goes live with it, so that one must be whole too.
    const { results: tests } = await c.env.DB.prepare("SELECT id, jurisdiction FROM app WHERE test_of = ? AND status <> 'deleting'").bind(app.id).all<Pick<App, "id" | "jurisdiction">>();
    for (const one of [app, ...tests]) {
      if (await halfRestored(c.env, one)) return c.json({ error: "closed_for_now", message: `A restore of ${one === app ? "this app" : `its test app ${one.id}`} stopped half way, or is still running. It goes on by itself, once an hour for 6 hours. After that, press Restore again. When it is done, you can set the app live.` }, 422);
    }
  }
  // A test app is stopped and started with its live app, or it would go on sending webhooks.
  const which = "(id = ?2 OR test_of = ?2) AND status <> 'deleting' AND (?1 <> 'live' OR rewound_json IS NULL)";
  const [, changed] = await c.env.DB.batch<Pick<App, "id" | "jurisdiction">>([
    c.env.DB.prepare(`INSERT INTO ops_audit (what, target, detail, time) SELECT 'app.status', id, 'status ' || status || ' to ' || ?1, ?3 FROM app WHERE ${which}`).bind(asked.ok.status, app.id, Date.now()),
    c.env.DB.prepare(`UPDATE app SET status = ?1 WHERE ${which} RETURNING id, jurisdiction`).bind(asked.ok.status, app.id),
  ]);
  if (asked.ok.status === "suspended") await closeOnline(c.env, changed!.results);
  return c.json({ id: app.id, status: asked.ok.status });
});

ops.post("/apps/:app/keys/revoke", async (c) => {
  const asked = read(c, z.strictObject({ name: z.string().max(100), prefix: z.string().max(20) }), await json(c));
  if ("no" in asked) return asked.no;
  const app = await appToChange(c.env.DB, param(c, "app"));
  if (!app) return refuse(c, "no_app");
  const { name, prefix } = asked.ok;
  const live = `FROM api_key WHERE app = ? AND name = ? AND prefix = ? AND ${WORKS}`;
  const now = Date.now();
  const [, revoked] = await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO ops_audit (what, target, detail, time) SELECT 'key.revoke', app, kind || ' key ' || prefix || ' live to revoked', ? ${live}`).bind(now, app.id, name, prefix, now),
    c.env.DB.prepare(`UPDATE api_key SET revoked = ? WHERE app = ? AND name = ? AND prefix = ? AND ${WORKS}`).bind(now, app.id, name, prefix, now),
  ]);
  if (!revoked!.meta.changes) return refuse(c, "no_key");
  // The owner, or the admins of a studio that has none.
  const { results: readers } = await c.env.DB.prepare("SELECT m.user FROM app a JOIN member m ON m.workspace = a.workspace WHERE a.id = ? AND m.role = iif(EXISTS (SELECT 1 FROM member WHERE workspace = a.workspace AND role = 'owner'), 'owner', 'admin')").bind(app.id).all<{ user: string }>();
  for (const { user } of readers) c.executionCtx.waitUntil(notify(c.env, user, "key_down"));
  return c.json({ revoked: true });
});

ops.post("/apps/:app/restore", async (c) => {
  // A day, a minute of the last 30 days, or the copy that was saved before an earlier restore, so that a wrong one can be undone.
  const asked = read(c, z.strictObject({ date: copyName }), await json(c));
  if ("no" in asked) return asked.no;
  const app = await appToChange(c.env.DB, param(c, "app"));
  if (!app) return refuse(c, "no_app");
  const { date } = asked.ok;
  if (!(await backupsOf(c.env, app.id)).some((copy) => copy.date === date)) {
    const no = Number.isNaN(minuteOf(date)) ? "no_backup" : await checkMinute(c.env, app, date);
    if (no) return refuse(c, no);
  }
  await audit(c.env.DB, "app.restore", app.id, RESTORE_OF + date).run();
  const work = countJob(c.env, (env) => restoreApp(env, app, date));
  // It goes on for a short time when the browser goes away. What is not done then, `finishRestores` does.
  c.executionCtx.waitUntil(work.catch(() => {}));
  try {
    return c.json(await work);
  } catch (error) {
    // Only the app of that minute can say that a restore was running then.
    if ((error as Error).message === REASONS.bad_minute) return refuse(c, "bad_minute");
    throw error;
  }
});

/* ---- Usage and cost ---- */

ops.get("/usage", async (c) => {
  const now = Date.now();
  const [all, jumped] = await Promise.all([appsNow(c.env.DB, now), jumps(c.env.DB, now)]);
  const jump = new Set(jumped.map(({ app }) => app));
  const apps = all.map(({ app, month }) => ({ ...app, ...month, jump: jump.has(app.id) })).sort((a, b) => b.cost_month - a.cost_month);
  return c.json({ month: dateOf(now).slice(0, 7), apps, total: sum(apps.map((app) => app.cost_month)), prices: PRICE_LIST, read_on: READ_ON } satisfies OpsUsage);
});

ops.get("/usage/:day", async (c) => {
  const day = z.iso.date().safeParse(c.req.param("day")).data;
  if (!day) return refuse(c, "not_found");
  const db = c.env.DB;
  const [used, joined, failed] = await Promise.all([
    db
      .prepare(`${EACH} SELECT u.*, app.name FROM each CROSS JOIN usage_day u ON u.app = each.id AND u.day = ? LEFT JOIN app ON app.id = u.app`)
      .bind(day)
      .all<UsageRow & { name: string | null }>(),
    db.prepare("SELECT count(*) AS n FROM user WHERE substr(createdAt, 1, 10) = ?").bind(day).first<{ n: number }>(),
    db.prepare("SELECT sum(times) AS times FROM ops_error_hour WHERE hour GLOB ? || 'T*'").bind(day).first<{ times: number }>(),
  ]);
  const apps = used.results
    .map((line) => ({ id: line.app, name: line.name, events: line.events, players: line.players, refused: sum(Object.values(reasonsIn(line.refused_json))), rows: line.rows_written, cost: cost(line) }))
    .sort((a, b) => b.cost - a.cost);
  return c.json({ day, errors: failed?.times ?? 0, sign_ups: joined?.n ?? 0, apps } satisfies OpsUsageDay);
});

/* ---- Errors and jobs ---- */

ops.get("/errors", async (c) => {
  const db = c.env.DB;
  const now = Date.now();
  const [errors, states, { hours, usual, high }] = await Promise.all([
    db
      .prepare(
        `SELECT cause, place, name, message, app, first, last, times, solved, again, version, iif(muted > ?1, muted, NULL) AS muted, (SELECT name FROM app WHERE id = ops_error.app) AS app_name
         FROM ops_error ORDER BY solved IS NOT NULL, last DESC LIMIT 200`,
      )
      .bind(now)
      .all<Omit<OpsError, "says" | "next" | "short" | "muted"> & { muted: number | null }>(),
    jobStates(db, now),
    errorHours(db, now),
  ]);
  const jobs = await Promise.all(
    states.map(async ({ job, late }) => {
      const { results } = await db.prepare("SELECT started, ended, ok, note FROM job_run WHERE job = ? ORDER BY started DESC LIMIT 10").bind(job).all<{ started: number; ended: number | null; ok: number | null; note: string | null }>();
      return { job, late, runs: results.map((run) => ({ ...run, ok: run.ok === null ? null : !!run.ok })) };
    }),
  );
  const said = errors.results.map((error): OpsError => {
    const { says, next, short = false } = meaningOf(error);
    return { ...error, says, next, short, muted: error.muted === UNTIL_SOLVED ? "solved" : error.muted };
  });
  return c.json({ errors: said, jobs, hours, usual, high } satisfies OpsErrors);
});

ops.post("/errors/:cause/solve", async (c) => {
  const cause = param(c, "cause");
  const [, solved] = await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO ops_audit (what, target, detail, time) SELECT 'error.solve', cause, 'open to solved', ?1 FROM ops_error WHERE cause = ?2 AND solved IS NULL").bind(Date.now(), cause),
    c.env.DB.prepare("UPDATE ops_error SET solved = ?1, muted = NULL WHERE cause = ?2 AND solved IS NULL").bind(Date.now(), cause),
    // It is no news any more, and it is news again when it comes back.
    c.env.DB.prepare("DELETE FROM ops_alert WHERE cause = ? AND changes() > 0").bind(cause),
  ]);
  if (solved!.meta.changes) return c.json({ solved: true });
  // A second click is fine.
  return (await c.env.DB.prepare("SELECT 1 FROM ops_error WHERE cause = ?").bind(cause).first()) ? c.json({ solved: true }) : refuse(c, "no_error");
});

/** How long a cause sends no mail, in days. The desk goes on to count it. */
const MUTES = { day: 1, week: 7, month: 30, solved: null, off: 0 };
ops.post("/errors/:cause/mute", async (c) => {
  const asked = read(c, z.strictObject({ mute: z.enum(["day", "week", "month", "solved", "off"]) }), await json(c));
  if ("no" in asked) return asked.no;
  const { mute } = asked.ok;
  const [cause, now, days] = [param(c, "cause"), Date.now(), MUTES[mute]];
  const until = days === null ? UNTIL_SOLVED : days ? now + days * DAY : null;
  const [muted] = await c.env.DB.batch([
    c.env.DB.prepare("UPDATE ops_error SET muted = ? WHERE cause = ?").bind(until, cause),
    c.env.DB.prepare("INSERT INTO ops_audit (what, target, detail, time) SELECT 'error.mute', ?, ?, ? WHERE changes() > 0").bind(cause, `mails ${mute === "off" ? "on" : mute === "solved" ? "off until it is solved" : `off for a ${mute}`}`, now),
    // Nor is it in the next summary.
    c.env.DB.prepare("UPDATE ops_alert SET waits = NULL, waiting = NULL WHERE cause = ? AND ? <> 'off'").bind(cause, mute),
  ]);
  return muted!.meta.changes ? c.json({ muted: until === UNTIL_SOLVED ? "solved" : until }) : refuse(c, "no_error");
});

ops.post("/jobs/:job/run", async (c) => {
  const job = param(c, "job");
  if (!Object.hasOwn(JOBS, job)) return c.json({ error: "not_found" }, 404);
  await audit(c.env.DB, "job.run", job, "started by hand").run();
  return c.json({ ok: await countJob(c.env, (env) => runJob(env, job as Job, Date.now())) });
});

/** `person`: their account and every studio that they own, as on their page. */
ops.get("/audit", async (c) => {
  const asked = read(c, z.strictObject({ before, app: ID.optional(), workspace: ID.optional(), person: ID.optional(), by: z.enum(["owner", US, "developer", "agent", "key"]).optional() }), c.req.query());
  if ("no" in asked) return asked.no;
  const { workspace, person, ...rest } = asked.ok;
  const owned = person === undefined ? [] : (await c.env.DB.prepare(ownedBy("?")).bind(person).all<{ workspace: string }>()).results.map(({ workspace }) => workspace);
  const workspaces = [workspace, person, ...owned].filter((id) => id !== undefined);
  return c.json(await auditLines(c.env.DB, c.var.user, { ...rest, workspaces: workspaces.length ? workspaces : undefined }));
});

/* ---- Settings ---- */

const settingsNow = async (env: Env) => {
  // Whether no login exists but the owner's, with the owner as `isOwner` in mail.ts reads it. The pages then leave out what needs other people.
  const other = await env.DB.prepare('SELECT 1 FROM "user" WHERE lower(email) <> ? LIMIT 1').bind(env.OPS_ROOT_EMAIL.trim().toLowerCase()).first();
  return { ...(await settings(env.DB)), upload_wording: wordingState("uploads", await uploadWords(env.DB)), email: await canMail(env), ai: hasModel(env), cloudflare: loginOf(env), alone: !other } as OpsSettings;
};
/* The spending limits of the copy: worker/guard.ts. */
const limitsNow = async (env: Env): Promise<OpsLimits> => {
  const { own: _, ...said } = await limitsOfLevel(env.DB, null);
  const { fewer, none } = await fewerBackups(env.DB);
  const { results } = await env.DB.prepare("SELECT id AS app, name FROM app WHERE status <> 'deleting' AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify([...Object.keys(fewer), ...none])).all<{ app: string; name: string }>();
  const backups = { fewer: results.filter(({ app }) => fewer[app]).map((one) => ({ ...one, since: fewer[one.app]! })), none: results.filter(({ app }) => none.includes(app)) };
  return { ...said, defaults: copyShape.parse({ plan: said.settings.plan }), mail: await canMail(env), backups };
};
ops.get("/limits", async (c) => c.json(await limitsNow(c.env)));
ops.put("/limits", async (c) => {
  const asked = read(c, copyShape, await json(c));
  if ("no" in asked) return asked.no;
  await saveCopyLimits(c.env.DB, asked.ok);
  return c.json(await limitsNow(c.env));
});

/* Which alerts come by mail, and when: worker/alerts.ts. */
const alertsNow = async (db: D1Database): Promise<OpsAlerts> => {
  const [{ on, rules }, waiting] = await Promise.all([alertRules(db), db.prepare("SELECT ifnull(sum(kind = 'limits'), 0) AS limits, count(*) AS n FROM ops_alert WHERE waits IS NOT NULL").first<{ limits: number; n: number }>()]);
  return { rules, defaults: ALERT_RULES, alerts: on ? "on" : "off", waiting: waiting!.n - (rules.kinds.limits === "now" ? waiting!.limits : 0) }; // Those wait for the next mail about limits.
};
ops.get("/alerts", async (c) => c.json(await alertsNow(c.env.DB)));
ops.put("/alerts", async (c) => {
  const asked = read(c, alertShape, await json(c));
  if ("no" in asked) return asked.no;
  await saveAlertRules(c.env.DB, asked.ok);
  return c.json(await alertsNow(c.env.DB));
});

ops.get("/settings", async (c) => c.json(await settingsNow(c.env)));

/* Whether email works, the test mail, and where the alerts go: worker/alert-mail.ts. */
ops.get("/mail", async (c) => c.json(await opsMail(c.env, c.var.user)));
const inbox = z.email().max(254).toLowerCase();
ops.post("/mail/test", async (c) => {
  const asked = read(c, z.strictObject({ to: inbox.optional(), from: inbox.optional(), players_from: inbox.optional() }).refine(({ from, players_from }) => !from || !players_from, "Send one new sender at a time."), await json(c));
  if ("no" in asked) return asked.no;
  const user = c.var.user;
  const { to = c.env.OPS_ROOT_EMAIL.trim(), ...senders } = asked.ok;
  const went = await testMail(c.env, user, to, senders);
  if (typeof went === "string") return refuse(c, went);
  // A mail was tried. The line has no address and no code.
  await audit(c.env.DB, "mail.test", null, went.sent ? "sent" : "failed").run();
  return c.json({ ...went, now: await opsMail(c.env, user) } satisfies TestMail);
});
ops.post("/mail/confirm", async (c) => {
  const asked = read(c, z.strictObject({ to: inbox.optional(), code: z.string().trim().regex(/^\d{6}$/, "Send the 6 digits of the code.") }), await json(c));
  if ("no" in asked) return asked.no;
  const user = c.var.user;
  const why = await confirmAlerts(c.env, user, asked.ok.to ?? c.env.OPS_ROOT_EMAIL.trim(), asked.ok.code);
  return why ? refuse(c, why) : c.json(await opsMail(c.env, user));
});
ops.delete("/mail/players-from", async (c) => {
  await shareSender(c.env);
  return c.json(await opsMail(c.env, c.var.user));
});
ops.delete("/mail/alert-to", async (c) => {
  await ownAddress(c.env);
  return c.json(await opsMail(c.env, c.var.user));
});

const onOff = z.enum(["on", "off"]);
/** Two desks can finish the first setup at once, and the slower one must not open it again. */
const FINISHED = "?1 = 'first_setup' AND ifnull((SELECT value FROM ops_setting WHERE name = 'first_setup'), '') = 'done'";
ops.patch("/settings", async (c) => {
  const change = z
    .strictObject({ first_setup: z.enum(["plan", "mail", "who", "list", "done"]), intake: onOff, mcp: onOff, alerts: onOff, studio_moves: onOff, directory: onOff, check_pictures: onOff, quiet_login_months: z.string().regex(MONTHS, 'Send "off", or a number of months from 6 to 120.'),
      upload_wording: uploadWording.nullable(),
      run_by: z.string().trim().max(120).regex(/^[^\x00-\x1f\x7f]*$/, "Send one line of text."),
      run_by_contact: z.union([z.literal(""), z.email().max(254), webAddress], "Send an email address or an https page."),
      run_by_notice: z.union([z.literal(""), webAddress], "Send the https address of the notice."),
    })
    .partial()
    .refine((asked) => Object.keys(asked).length > 0, "Name at least one setting.");
  const asked = read(c, change, await json(c));
  if ("no" in asked) return asked.no;
  if (asked.ok.check_pictures === "on" && !hasModel(c.env)) return refuse(c, "no_ai_checks");
  const { upload_wording, ...texts } = asked.ok;
  const words = upload_wording && ownWords("uploads", upload_wording);
  await c.env.DB.batch(
    (Object.entries(texts) as [Setting, string][]).flatMap(([name, value]) => [
      c.env.DB
        .prepare(`INSERT INTO ops_audit (what, target, detail, time) SELECT 'setting.' || ?1, NULL, iif(?1 GLOB 'run_by*', ?1, ?1 || ' ' || ifnull((SELECT value FROM ops_setting WHERE name = ?1), ?2) || ' to ' || ?3), ?4 WHERE NOT (${FINISHED})`) // Who runs the copy can be a person, so the log has no name and no address.
        .bind(name, SETTINGS[name], value, Date.now()),
      c.env.DB.prepare(`INSERT INTO ops_setting (name, value) VALUES (?1, ?2) ON CONFLICT DO UPDATE SET value = excluded.value WHERE NOT (${FINISHED})`).bind(name, value),
    ])
      // A mail named a day by the old number, so nobody goes by it.
      .concat(asked.ok.quiet_login_months === undefined ? [] : c.env.DB.prepare("UPDATE last_sign_in SET warned = NULL WHERE warned IS NOT NULL"))
      // The log names the fields and not the words. Only what differs from ours is stored, so an update of ours reaches the rest.
      .concat(upload_wording === undefined ? [] : [
        audit(c.env.DB, "setting.upload_wording", null, `upload_wording ${words ? `own ${Object.keys(words).join(", ")}` : "ours"}`),
        words
          ? c.env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES ('upload_wording', ?) ON CONFLICT DO UPDATE SET value = excluded.value").bind(JSON.stringify(words))
          : c.env.DB.prepare("DELETE FROM ops_setting WHERE name = 'upload_wording'"),
      ]),
  );
  return c.json(await settingsNow(c.env));
});
ops.get("/quiet", async (c) => c.json(await quietNow(c.env, Date.now())));

/* The end of the service: worker/ending.ts. A stolen session that is some minutes old can do none of it. */

ops.get("/ending", async (c) => c.json(await endingNow(c.env, Date.now())));

const day = z.iso.date();
ops.put("/ending", freshSignIn, async (c) => {
  const asked = read(c, z.strictObject({ from: day.nullable(), last_day: day, word: z.string().max(100) }), await json(c));
  if ("no" in asked) return asked.no;
  if (asked.ok.word !== WORD) return refuse(c, "confirm_mismatch");
  const why = await setLastDay(c.env.DB, asked.ok.from, asked.ok.last_day, Date.now());
  return why ? refuse(c, why) : c.json(await endingNow(c.env, Date.now()));
});
ops.delete("/ending", freshSignIn, async (c) => {
  const asked = read(c, z.strictObject({ from: day }), await json(c));
  if ("no" in asked) return asked.no;
  const why = await callOff(c.env.DB, asked.ok.from, Date.now());
  return why ? refuse(c, why) : c.json(await endingNow(c.env, Date.now()));
});

/* The license of this copy: worker/license.ts. The key goes in and never comes out: no answer, no line of the audit and no refusal holds it. */

const readNow = (text: string | null) => readLicense(text, LICENSE_KEYS, Date.now());
async function licenseNow(db: D1Database): Promise<OpsLicense> {
  const [read, many_players] = [await readNow(await savedLicense(db)), await manyPlayers(db, Date.now())];
  if (!("license" in read)) return { state: read.state, license: null, hides_name: false, name_until: null, many_players };
  return { ...read, many_players, hides_name: hidesName(read.license, Date.now()), name_until: nameUntil(read.license) };
}
/** How many played in the busier month, this one or the last, when they are many and no key is saved. Who plays two games counts twice. It stays in this copy: the desk shows it, and nothing sends it. */
async function manyPlayers(db: D1Database, now: number) {
  const last = new Date(now);
  last.setUTCDate(0); // The last day of the month before.
  const most = await db
    .prepare("SELECT max(players) AS most FROM (SELECT sum(month_players) AS players FROM usage_day WHERE day >= ? AND app IN (SELECT id FROM app WHERE test_of IS NULL) GROUP BY substr(day, 1, 7)) WHERE NOT EXISTS (SELECT 1 FROM ops_setting WHERE name = 'license')")
    .bind(`${dateOf(last.getTime()).slice(0, 7)}-01`)
    .first<number>("most");
  return most !== null && most >= MANY_PLAYERS ? most : null;
}
/** For the audit. The key itself is in no line of it. */
const licenseWords = (read: Awaited<ReturnType<typeof readNow>>) => ("license" in read ? `until ${read.license.until}` : read.state === "none" ? "none" : "a key that does not work");

ops.get("/license", async (c) => c.json(await licenseNow(c.env.DB)));
ops.put("/license", async (c) => {
  const asked = read(c, z.strictObject({ key: z.string().min(1).max(3000), sure: z.boolean().default(false) }), await json(c));
  if ("no" in asked) return asked.no;
  const key = asked.ok.key.replace(/\s+/g, ""); // A mail breaks a long line.
  const [db, now] = [c.env.DB, Date.now()];
  const [next, saved] = [await readNow(key), await savedLicense(db)];
  if (!("license" in next)) return refuse(c, next.state === "unknown_key" ? "license_unknown_key" : "license_wrong");
  if (key === saved) return c.json(await licenseNow(db));
  const old = await readNow(saved);
  if ("license" in old && !asked.ok.sure) {
    if (next.license.until < old.license.until) return refuse(c, "license_ends_earlier");
    if (next.state === "starts" && hidesName(old.license, now)) return refuse(c, "license_starts_later");
  }
  await db.batch([
    db.prepare("INSERT INTO ops_setting (name, value) VALUES ('license', ?) ON CONFLICT DO UPDATE SET value = excluded.value").bind(key),
    audit(db, "license.save", next.license.order, `license ${licenseWords(old)} to ${licenseWords(next)}`),
  ]);
  return c.json(await licenseNow(db));
});
ops.delete("/license", async (c) => {
  const db = c.env.DB;
  const old = await readNow(await savedLicense(db));
  if (old.state !== "none")
    await db.batch([db.prepare("DELETE FROM ops_setting WHERE name = 'license'"), audit(db, "license.remove", "license" in old ? old.license.order : null, `license ${licenseWords(old)} to none`)]);
  return c.json(await licenseNow(db));
});

/* The directory. worker/directory.ts has the rules, and writes the line in the audit with each decision. */

ops.get("/directory", async (c) => c.json(await deskListings(c.env)));
/** A screenshot that waits for a yes has no address for anybody else. */
ops.get("/pictures/:picture", async (c) => (await privatePicture(c.env, param(c, "picture"), null)) ?? refuse(c, "no_picture"));

const version = z.strictObject({ changed: z.int().positive() }); // Which words and pictures the owner read.
const DECISIONS = {
  yes: version,
  no: version.extend({ reason: z.enum(Object.keys(REFUSALS) as [keyof typeof REFUSALS, ...(keyof typeof REFUSALS)[]]) }),
  down: z.strictObject({}),
};

for (const say of Object.keys(DECISIONS) as (keyof typeof DECISIONS)[]) {
  ops.post(`/directory/:app/${say}`, async (c) => {
    const asked = read(c, DECISIONS[say], await json(c));
    if ("no" in asked) return asked.no;
    const said = await decide(c.env, param(c, "app"), { say, ...asked.ok } as Decision);
    return "refused" in said ? refuse(c, said.refused!) : c.json(said);
  });
}

// Nothing below /api/ops falls through to the API of the developers.
ops.all("*", (c) => c.json({ error: "not_found" }, 404));
