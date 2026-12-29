import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { build } from "../scripts/site";
import { AGENTS } from "../site/guides";
import { DELETE_PLAYER, FIREBASE, LESSONS, PLAYS_TABLE, STREAK_QUERY, SUPABASE } from "../site/how-to";
import { appObject } from "../worker/app-object";
import { readProgress } from "../worker/app-object/progress";
import { countEvent } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import { APP } from "../worker/reference";
import { setup as setupSchema } from "../worker/schemas";
import { liveApp, madeStudio, secretFor, worker } from "./agent";
import { room } from "./room";

/*
 * The guides of site/how-to.tsx. The SQL of the streak guide runs here and is held against the engine where the offset changes.
 * Both functions of the guide for Firebase and Supabase run as they stand, against the real Worker.
 */

const HOUR = 3_600_000;
const at = Date.parse;
const files = build();

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  for (const statement of PLAYS_TABLE.replace(/--.*$/gm, "").split(";")) if (statement.trim()) await env.DB.prepare(statement).run();
});
afterAll(() => vi.useRealTimers());

/** A moment in UTC, and the player's offset from UTC then, in minutes. */
type Play = [time: string, offset: number];
const BERLIN_SPRING: Play[] = [["2027-03-26T22:30:00Z", 60], ["2027-03-27T22:30:00Z", 60], ["2027-03-28T21:30:00Z", 120], ["2027-03-29T21:30:00Z", 120]];
const CASES: { name: string; plays: Play[]; streak: number }[] = [
  { name: "clocks-forward", plays: BERLIN_SPRING, streak: 4 },
  { name: "clocks-back", plays: [["2027-10-29T21:30:00Z", 120], ["2027-10-30T21:30:00Z", 120], ["2027-10-31T22:30:00Z", 60], ["2027-11-01T22:30:00Z", 60]], streak: 4 },
  // From Tokyo to Los Angeles: the 11th happens twice there, and counts once.
  { name: "flight-west", plays: [["2027-05-10T14:00:00Z", 540], ["2027-05-11T14:00:00Z", 540], ["2027-05-12T03:00:00Z", -420], ["2027-05-13T03:00:00Z", -420]], streak: 3 },
  // Overnight from Honolulu to Auckland: the 11th never happens for them.
  { name: "flight-east", plays: [["2027-05-11T09:00:00Z", -600], ["2027-05-12T09:00:00Z", 720]], streak: 1 },
  // Twice on one day, and one missed day before.
  { name: "gap", plays: [["2027-06-01T12:00:00Z", 0], ["2027-06-03T12:00:00Z", 0], ["2027-06-03T18:00:00Z", 0]], streak: 1 },
];

/** The same plays, given to the engine as events that arrive at once. `standing` reads the streak as the API does. */
async function engine(name: string, plays: Play[], dayStarts = 0) {
  const object = () => appObject(env, { id: `how-to-${name}`, jurisdiction: "eu" });
  await runInDurableObject(object(), (app) => {
    saveSetup(app.store, setupSchema.parse({ streaks: [{ key: "days", title: "Days", on: "go", day_starts: dayStarts }] }), at(plays[0]![0]));
    for (const [i, [time, offset]] of plays.entries()) countEvent(app.store, { player: name, key: `k${i}`, at: at(time), actions: [{ name: "go", amount: 1 }], utc_offset: offset }, room(1e9), at(time));
  });
  return (now: number, offset: number) => runInDurableObject(object(), (app) => (readProgress(app.store, name, offset, now) as any).streaks[0].run as number);
}

async function insert(name: string, plays: Play[]) {
  await env.DB.batch(plays.map(([time, offset]) => env.DB.prepare("INSERT INTO plays (player, played_at, utc_offset) VALUES (?, ?, ?)").bind(name, time, offset)));
}
const query = async (name: string, now: number, offset: number, sql = STREAK_QUERY) =>
  (await env.DB.prepare(sql).bind(name, new Date(now).toISOString(), offset).first<{ streak: number }>())?.streak ?? 0;

describe("the SQL of the streak guide", () => {
  it.each(CASES)("counts as the engine does: $name", async ({ name, plays, streak }) => {
    await insert(name, plays);
    const standing = await engine(name, plays);
    const [last, offset] = [at(plays.at(-1)![0]), plays.at(-1)![1]];
    // At once, the next day, when the streak still counts, and a day later, when it has ended.
    for (const [now, run] of [[last, streak], [last + 24 * HOUR, streak], [last + 48 * HOUR, 0]] as const) {
      expect([await query(name, now, offset), await standing(now, offset)], new Date(now).toISOString()).toEqual([run, run]);
    }
  });

  it("says 3 where one offset on the player is used for every old row, as the guide says", async () => {
    await insert("one-zone", BERLIN_SPRING.map(([time]) => [time, 120]));
    expect(await query("one-zone", at(BERLIN_SPRING.at(-1)![0]), 120)).toBe(3);
  });

  it("counts a late night for the day before with the change that the guide names", async () => {
    // 23:00 on the 1st, 1 a.m. on the 3rd, 23:00 on the 3rd, at UTC.
    const plays: Play[] = [["2027-07-01T23:00:00Z", 0], ["2027-07-03T01:00:00Z", 0], ["2027-07-03T23:00:00Z", 0]];
    await insert("night", plays);
    const standing = await engine("night", plays, 120);
    // The two changes are read from the page, so that what a reader types is what runs.
    const [, days, having] = files["docs/streaks-time-zones.md"]!.match(/use `([^`]+)` in `days` and `([^`]+)` in `HAVING`/)!;
    const night = STREAK_QUERY.replace("utc_offset || ' minutes'", `${days} || ' minutes'`).replace("?3 || ' minutes'", `${having} || ' minutes'`);
    const last = at(plays.at(-1)![0]);
    expect([await query("night", last, 0), await query("night", last, 0, night), await standing(last, 0)]).toEqual([1, 3, 3]);
  });

  it("stands on the page as it runs here", () => {
    const page = files["docs/streaks-time-zones.md"]!;
    for (const [language, code] of [["sql", PLAYS_TABLE], ["sql", STREAK_QUERY]]) expect(page).toContain(`\`\`\`${language}\n${code}\n\`\`\``);
  });
});

/** A function of the guide without its imports, with a stand-in for each thing that its platform gives it, and for the `finishedAt` that its reader writes. */
async function functionsOf(secret: string, done: (user: string, attempt: string) => string | null = () => null) {
  const fetch = (url: string, init: RequestInit) => worker(url, init);
  const body = (code: string) => code.replace(/^import .*$/gm, "").replace("return null;", "return done(user, attempt);");
  const Deno = { env: { get: (name: string) => (name === "SCOREROOST_KEY" ? secret : undefined) } };
  const withSupabase = (_: object, handler: (req: Request, ctx: object) => Promise<Response>) => (req: Request) => handler(req, { userClaims: { id: "8f14e45f-ceea-467a-9af0-fdbc0d41c4a1" } });
  const supabase = new Function("done", "withSupabase", "Deno", "fetch", body(SUPABASE).replace("export default", "return"))(done, withSupabase, Deno, fetch) as { fetch: (req: Request) => Promise<Response> };
  const onCall = (_: object, handler: (request: object) => Promise<object>) => handler;
  const defineSecret = (name: string) => ({ value: () => (name === "SCOREROOST_KEY" ? secret : undefined) });
  class HttpsError extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  }
  const firebase = new Function("done", "onCall", "defineSecret", "HttpsError", "fetch", body(FIREBASE).replace("export const lessonDone =", "return"))(done, onCall, defineSecret, HttpsError, fetch) as (request: object) => Promise<any>;
  return {
    supabase: async (sent: object) => {
      const res = await supabase.fetch(new Request("https://project.example/functions/v1/lesson-done", { method: "POST", body: JSON.stringify(sent) }));
      return { status: res.status, body: (await res.json()) as any };
    },
    firebase: (data: object, uid: string | null = "kq3VbS0nUeXh2mJ9tYwZ4rLc7Ad2") => firebase({ data, auth: uid && { uid } }),
  };
}

describe("the functions for Supabase and Firebase", () => {
  it("send a lesson that counts for the streak, XP, the achievement and the league, once, with a key for sending", async () => {
    vi.setSystemTime(at("2027-04-05T10:00:00Z"));
    const actor = { user: "owner of how-to", workspace: "how-to", role: "owner" as const };
    await madeStudio(actor.workspace);
    const { app, secret } = await liveApp(actor);
    const saved = await worker(`${APP}/v1/setup`, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify(LESSONS) });
    expect(await saved.json()).toMatchObject({ saved: true });
    const key = await secretFor(actor, app, "send");
    // The developer's own data: when each attempt was finished.
    const finished = new Map(["a-1", "a-3", "a-4"].map((attempt) => [attempt, "2027-04-05T09:59:00+00:00"]));
    const run = await functionsOf(key, (_, attempt) => finished.get(attempt) ?? null);

    const counted = { duplicate: false, streaks: [{ run: 1 }], points: [{ currency: "xp", amount: 10 }], leagues: [expect.objectContaining({ league: "weekly" })] };
    expect(await run.supabase({ attempt: "a-1", utc_offset: 120 })).toMatchObject({ status: 200, body: counted });
    expect(await run.supabase({ attempt: "a-1", utc_offset: 120 })).toEqual({ status: 200, body: { duplicate: true } });
    expect(await run.supabase({ utc_offset: 120 })).toEqual({ status: 400, body: { error: "no_attempt" } });
    expect(await run.firebase({ attempt: "a-1", utc_offset: -300 })).toMatchObject(counted);
    expect(await run.firebase({ attempt: "a-1", utc_offset: -300 })).toEqual({ duplicate: true });
    await expect(run.firebase({ attempt: "a-2" }, null)).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(run.firebase({})).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(run.firebase({ attempt: "a-3", utc_offset: "two" })).rejects.toMatchObject({ code: "internal" });
    // Without an offset the day is in UTC.
    expect(await run.firebase({ attempt: "a-4" }, "another")).toMatchObject(counted);
    // An attempt that the developer's data doesn't have, and a function whose lookup nobody has written yet.
    await expect(run.firebase({ attempt: "made-up" })).rejects.toMatchObject({ code: "invalid-argument" });
    expect(await (await functionsOf(key)).supabase({ attempt: "a-1" })).toEqual({ status: 400, body: { error: "no_attempt" } });
    // Nine days later the key is forgotten. The event has the time when the attempt was finished, so it can't count again.
    vi.setSystemTime(at("2027-04-14T10:00:00Z"));
    expect(await run.supabase({ attempt: "a-1", utc_offset: 120 })).toMatchObject({ body: { error: "too_old" } });
    await expect(run.firebase({ attempt: "a-1" })).rejects.toMatchObject({ code: "internal" });
  });

  it("and the player goes with the account, with a full key", async () => {
    const actor = { user: "owner of how-to-gone", workspace: "how-to-gone", role: "owner" as const };
    await madeStudio(actor.workspace);
    const { app, secret } = await liveApp(actor);
    const headers = { Authorization: `Bearer ${secret}` };
    await worker(`${APP}/v1/setup`, { method: "POST", headers, body: JSON.stringify(LESSONS) });
    await (await functionsOf(await secretFor(actor, app, "send"), () => new Date().toISOString())).firebase({ attempt: "a-1" }, "gone-1");
    const gone = async (key: string) =>
      (await new Function("fetch", "user", "process", `return (async () => {\n${DELETE_PLAYER}\nreturn res.json();\n})();`)((url: string, init: RequestInit) => worker(url, init), { id: "gone-1" }, { env: { SCOREROOST_FULL_KEY: key } })) as object;
    // With a key for sending the sample stops, so the account stays until the player can go.
    await expect(gone(await secretFor(actor, app, "send"))).rejects.toThrow("not deleted");
    expect(await gone(secret)).toMatchObject({ deleted: true });
    expect((await worker(`${APP}/v1/players/gone-1/progress`, { headers })).status).toBe(404);
  });
});

describe("the guide for a coding agent", () => {
  it("has the commands of the page about the MCP server, for Claude Code and Cursor", () => {
    const steps = AGENTS.filter(({ name }) => name === "Claude Code" || name === "Cursor").flatMap(({ steps }) => steps);
    expect(steps.length).toBeGreaterThan(3);
    for (const [, command] of steps) for (const page of ["claude-code-cursor", "mcp"]) expect(files[`docs/${page}.md`], page).toContain(command);
  });
});
