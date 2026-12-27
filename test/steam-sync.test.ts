import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { inboxLife } from "../worker/app-object/inbox";
import * as push from "../worker/app-object/push";
import * as sender from "../worker/app-object/push-send";
import { steamDue } from "../worker/app-object/steam";
import { dateOf } from "../worker/app-object/store";
import type { Store } from "../worker/app-object/store";
import { type Actor, type App, createTestApp } from "../worker/apps";
import { backUp, restoreApp } from "../worker/backup";
import { studioLines } from "../worker/copies";
import { deleteApp } from "../worker/deletion";
import { STEAM_GONE_DAYS } from "../worker/end-dates";
import { runJob } from "../worker/jobs";
import { addPublicKey } from "../worker/public-keys";
import { saveSteamKey } from "../worker/sign-in-ids";
import { forgetRefusals } from "../worker/steam";
import { Agent, Person, SITE, liveApp, secretFor, studioOf, worker } from "./agent";
import { limitRows, room } from "./room";
import { turns } from "./wait";

/* An app that is connected with Steam, and the players who said yes. Steam is answered here, and no other address is asked. As a rule it is down for what we send, so that what waits stays where a test can see it. The tests of the sending turn it on. */

const STEAM = "https://partner.steam-api.com/";
const KEY = "0123456789abcdef0123456789ABCDEF"; // Made up.
const [ONE, TWO] = ["76561197960287930", "76561197960287931"];
const LOTS = room(1e9);
const DAY = 86_400_000;
let who = ONE;
let lists: () => Response;
let asked: string[] = [];
type Sent = { call: "score" | "remove" | "unlock"; [name: string]: string };
const WRITES = { "ISteamLeaderboards/SetLeaderboardScore": "score", "ISteamLeaderboards/DeleteLeaderboardScore": "remove", "ISteamUserStats/SetUserStatsForGame": "unlock" } as const;
let calls: Sent[] = [];
/** What Steam says to a call that writes. */
let writes: (sent: Sent) => Response | Promise<Response>;
const fine = () => Response.json({ result: { result: 1 } });
beforeEach(async () => {
  forgetRefusals();
  await env.DB.prepare("DELETE FROM verification WHERE identifier LIKE 'steam keys%'").run(); // The tries of a day, which all tests share.
  [who, asked, calls] = [ONE, [], []];
  writes = () => new Response(null, { status: 503 });
  lists = () => Response.json({ response: { result: 1, leaderboards: [{ id: 7001, name: "High score", entries: 3 }, { id: 7002, name: "Fastest" }] } });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    asked.push(url);
    if (url.startsWith(`${STEAM}ISteamUserAuth/AuthenticateUserTicket/v1/?`)) return Response.json({ response: { params: { result: "OK", steamid: who, ownersteamid: who, vacbanned: false, publisherbanned: false } } });
    if (url.startsWith(`${STEAM}ISteamLeaderboards/GetLeaderboardsForGame/v2/?`)) return lists();
    const path = /^https:\/\/partner\.steam-api\.com\/([^?]+)\/v1\/$/.exec(url)?.[1] as keyof typeof WRITES;
    if (WRITES[path]) {
      expect([init?.method, new Headers(init?.headers).get("x-webapi-key"), init?.redirect]).toEqual(["POST", KEY, "manual"]);
      const { appid, ...rest } = Object.fromEntries(init!.body as URLSearchParams) as Record<string, string>;
      expect(appid).toBe("480");
      const one = { call: WRITES[path], ...rest };
      calls.push(one);
      return writes(one);
    }
    throw new Error("No other address is asked.");
  });
});
afterEach(async () => {
  // An app of this test that wakes later would send its calls in the middle of another one.
  await Promise.all(mine.splice(0).map((app) => runInDurableObject(appObject(env, app), (_, state) => state.storage.deleteAlarm())));
  expect(asked.filter((url) => !/^https:\/\/partner\.steam-api\.com\/(ISteamUserAuth\/AuthenticateUserTicket\/v1|ISteamLeaderboards\/GetLeaderboardsForGame\/v2|ISteamLeaderboards\/(Set|Delete)LeaderboardScore\/v1|ISteamUserStats\/SetUserStatsForGame\/v1)\//.test(url))).toEqual([]);
  // A SteamID stands in the body of a call, and never in its address.
  expect(asked.filter((url) => url.includes("7656119"))).toEqual([]);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

let n = 0;
const mine: App[] = [];
type Made = { ann: Person; actor: Actor; app: App; key: string; ip: string };
/** A studio with a Steam app, and an app of ours that is connected with it unless `off`. */
async function made({ off = false } = {}): Promise<Made> {
  const ann = new Person(`steam-${++n}@scoreroost.test`);
  await ann.signIn();
  const actor = await studioOf(env.DB, (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(`steam-${n}@scoreroost.test`).first<string>("id"))!);
  const { app, key } = await more(actor);
  expect(await saveSteamKey(env, actor, 480, KEY)).toBeNull();
  const all = { ann, actor, app, key, ip: `10.9.0.${n}` };
  if (!off) expect((await page(all, "PUT", "", { app_id: 480 })).status).toBe(200);
  return all;
}
async function more(actor: Actor, name = `Game ${++n}`) {
  const { app, key } = (await liveApp(actor, { name })) as unknown as { app: App; key: string };
  mine.push(app);
  return { app, key: key ?? ((await addPublicKey(env.DB, actor, app, { name: "game", origins: [] })) as { key: string }).key };
}
const said = async (res: Response) => ({ status: res.status, body: (await res.json()) as any });
const page = async ({ ann, app }: Pick<Made, "ann" | "app">, method = "GET", path = "", body?: object) => said(await ann.open(`${SITE}/api/apps/${app.id}/steam${path}`, { method, headers: { Origin: SITE, "Content-Type": "application/json" }, body: body && JSON.stringify(body) }));
const pub = async ({ key, ip }: Made, method: string, path: string, body?: object, secret?: string) =>
  said(await worker(`${SITE}/v1/public/${key}${path}`, { method, headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip, ...(secret && { Authorization: `Bearer ${secret}` }) }, body: body && JSON.stringify(body) }));
const proof = async (game: Made, provider = "steam") => ({ provider, nonce: (await pub(game, "POST", "/sign-in/start", { provider })).body.nonce as string, token: { app_id: 480, ticket: "14000000ab".repeat(20) } });
const enter = async (game: Made, steam_sync?: boolean, extra: object = {}) => pub(game, "POST", "/sign-in", { ...(await proof(game)), steam_sync, ...extra });
const server = async ({ actor, app }: Made) => {
  const secret = await secretFor(actor, app);
  return async (method: string, path: string, body?: object) => said(await worker(`${SITE}/v1${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}`, "Idempotency-Key": crypto.randomUUID() }, body: body && JSON.stringify(body) }));
};
/** A player with the developer's own id. */
const play = async (call: Awaited<ReturnType<typeof server>>) => {
  await call("POST", "/setup", { boards: [{ key: "own", title: "Own", mode: "best" }] });
  expect((await call("POST", "/events", { player: "u1", occurred_at: new Date().toISOString(), scores: [{ board: "own", score: 1 }] })).status).toBe(200);
};
const inside = <T>({ app }: Pick<Made, "app">, run: (store: Store) => T) => runInDurableObject(appObject(env, app), ({ store }) => run(store));
const rows = (game: Pick<Made, "app">, table = "steam_player") => inside(game, (store) => store.all<any>(`SELECT * FROM ${table}`));
const linked = (game: Pick<Made, "app">) => inside(game, (store) => store.all<{ id: string; steam: string }>("SELECT external_id AS id, steam FROM steam_player JOIN player ON number = player ORDER BY number"));
const gone = async (game: Pick<Made, "app">) => (await rows(game, "steam_gone")).map(({ steam, board }) => [steam, board]);
/** As if these scores had gone to Steam. */
const sent = (game: Pick<Made, "app">, boards: Record<string, number> = { 7001: 50, 7002: 9 }) => inside(game, (store) => store.change(store.now(), () => store.all("UPDATE steam_player SET sent_json = ?", JSON.stringify({ boards, goals: ["ACH_ONE"] }))));
const BOTH = [[ONE, 7001], [ONE, 7002]];

describe("the connection", () => {
  it("is off, and an owner turns it on for one app", async () => {
    const game = await made({ off: true });
    const off = { app_id: null, choices: [480], state: "off", why: null, until: null, linked: 0, waiting: 0, failed: 0, too_large: 0, removing: 0, not_removed: 0, calls_today: 0 };
    expect((await page(game)).body).toEqual(off);
    expect(await page(game, "PUT", "", { app_id: 570 })).toMatchObject({ status: 404, body: { error: "unknown_steam_app" } });
    for (const bad of [{}, { app_id: null }, { app_id: 0 }, { app_id: 480, more: 1 }]) expect((await page(game, "PUT", "", bad)).body.error).toBe("bad_request");
    const on = { ...off, app_id: 480, state: "on" };
    for (let i = 0; i < 2; i++) expect(await page(game, "PUT", "", { app_id: 480 })).toEqual({ status: 200, body: on });

    // One of ours for one at Steam, both ways.
    const other = { ...game, ...(await more(game.actor)) };
    expect((await page(other)).body.choices).toEqual([]);
    expect(await page(other, "PUT", "", { app_id: 480 })).toMatchObject({ status: 409, body: { error: "steam_app_taken" } });
    await saveSteamKey(env, game.actor, 570, KEY);
    expect(await page(game, "PUT", "", { app_id: 570 })).toMatchObject({ status: 409, body: { error: "steam_connected" } });

    for (let i = 0; i < 2; i++) expect((await page(game, "DELETE")).body).toMatchObject({ app_id: null, state: "off", choices: [480, 570] });
    expect((await page(other, "PUT", "", { app_id: 480 })).status).toBe(200);
    const { results } = await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND what LIKE 'app.steam%' ORDER BY rowid").bind(game.app.id).all<{ what: string }>();
    expect(results.map(({ what }) => what)).toEqual(["app.steam 480", "app.steam_off"]); // The same again writes no line.
  });

  it("lets two apps that ask at once not both have it", async () => {
    const game = await made({ off: true });
    const other = { ...game, ...(await more(game.actor)) };
    const both = await Promise.all([game, other].map((one) => page(one, "PUT", "", { app_id: 480 })));
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect([(await page(game)).body.state, (await page(other)).body.state].sort()).toEqual(["off", "on"]);
  });

  it("is not for a test app, an app for children, another studio, or somebody without the right", async () => {
    const game = await made({ off: true });
    const test = (await createTestApp(env, game.actor, game.app)) as App;
    expect((await page({ ...game, app: test })).body.choices).toEqual([]);
    expect(await page({ ...game, app: test }, "PUT", "", { app_id: 480 })).toMatchObject({ status: 409, body: { error: "steam_live_only" } });
    const stranger = await made();
    for (const [method, path, body] of [["GET", ""], ["PUT", "", { app_id: 480 }], ["DELETE", ""], ["GET", "/leaderboards"]] as [string, string, object?][])
      expect((await page({ ann: stranger.ann, app: game.app }, method, path, body)).status, method + path).toBe(404);

    const role = (role: string) => env.DB.prepare("UPDATE member SET role = ? WHERE workspace = ?").bind(role, game.actor.workspace).run();
    await role("member");
    expect((await page(game)).status).toBe(200);
    for (const [method, path, body] of [["PUT", "", { app_id: 480 }], ["DELETE", ""], ["GET", "/leaderboards"]] as [string, string, object?][]) expect((await page(game, method, path, body)).body.error, method + path).toBe("not_allowed");
    await role("owner");

    const profile = (for_children: boolean) => server(game).then((call) => call("PUT", "/profile", { type: "game", name: "Nest", for_children }));
    expect((await profile(true)).status).toBe(200);
    expect(await page(game, "PUT", "", { app_id: 480 })).toMatchObject({ status: 409, body: { error: "not_for_children", features: ["steam_sync"] } });
    expect((await profile(false)).status).toBe(200);
    expect((await page(game, "PUT", "", { app_id: 480 })).status).toBe(200);
    expect((await profile(true)).body).toMatchObject({ error: "not_for_children", features: ["steam_sync"] });
  });

  it("forgets every SteamID at once when it goes off, also in a closed app that is over its limit", async () => {
    const game = await made();
    await enter(game, true);
    who = TWO;
    await enter(game, true);
    await sent(game);
    const used = () => inside(game, (store) => store.today(store.now()).rows_written);
    const before = await used();
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(game.app.id).run();
    await limitRows(game.app.id, 1);
    expect((await page(game, "PUT", "", { app_id: 480 })).status).not.toBe(200);
    expect((await page(game, "DELETE")).body).toMatchObject({ app_id: null, state: "off", linked: 0 });
    for (const table of ["steam_player", "steam_gone", "steam_state"]) expect(await rows(game, table)).toEqual([]);
    expect((await used()) - before).toBeLessThan(5);
  });

  it("ends with the key, and with the app", async () => {
    const game = await made();
    await enter(game, true);
    const res = await game.ann.open(`${SITE}/api/studios/${game.actor.workspace}/steam`, { method: "DELETE", headers: { Origin: SITE, "Content-Type": "application/json" }, body: JSON.stringify({ app_id: 480 }) });
    expect(res.status).toBe(200);
    expect(await rows(game)).toEqual([]);
    expect((await page(game)).body).toMatchObject({ app_id: null, choices: [], state: "off" });

    await saveSteamKey(env, game.actor, 480, KEY);
    await page(game, "PUT", "", { app_id: 480 });
    await deleteApp(env, game.app);
    const other = { ...game, ...(await more(game.actor)) };
    expect((await page(other, "PUT", "", { app_id: 480 })).status).toBe(200);
  });

  it("lists the leaderboards at Steam, and takes no answer that it does not know", async () => {
    const game = await made({ off: true });
    expect((await page(game, "GET", "/leaderboards")).body.error).toBe("steam_not_connected");
    await page(game, "PUT", "", { app_id: 480 });
    expect((await page(game, "GET", "/leaderboards")).body).toEqual({ leaderboards: [{ id: 7001, name: "High score" }, { id: 7002, name: "Fastest" }] });
    expect(asked.at(-1)).not.toContain(KEY);
    const many = Array.from({ length: 5000 }, (_, i) => ({ id: i + 1, name: `Board ${i}` }));
    lists = () => Response.json({ response: { leaderboards: many } });
    expect((await page(game, "GET", "/leaderboards")).body.leaderboards).toHaveLength(5000);
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const [answer, error] of [
      [() => Response.json({}), "steam_unavailable"],
      [() => Response.json({ response: { leaderboards: [{ id: "7001", name: "x" }] } }), "steam_unavailable"],
      [() => new Response("<html>"), "steam_unavailable"],
      [() => new Response(null, { status: 500 }), "steam_unavailable"],
      [() => new Response(null, { status: 403 }), "steam_refused"],
    ] as [() => Response, string][]) {
      lists = answer;
      expect((await page(game, "GET", "/leaderboards")).body.error).toBe(error);
    }
    const calls = asked.length;
    expect((await page(game, "GET", "/leaderboards")).body.error).toBe("steam_refused"); // Not asked again for a minute.
    expect(asked).toHaveLength(calls);
  });
});

describe("what goes where", () => {
  const board = (key: string, steam?: number | null, extra: object = {}) => ({ key, title: "B", mode: "best", steam, ...extra });
  const goal = (key: string, steam?: string[] | null, extra: object = {}) => ({ key, title: "G", steps: [{ on: "tap", count: 10 }], steam, ...extra });
  const levels = { levels: [5, 10] };

  it("is saved with the setup, stays when it is left out, and goes with null", async () => {
    const game = await made({ off: true });
    const call = await server(game);
    const now = async () => {
      const { boards, goals } = (await call("GET", "/setup")).body;
      return [boards.map((one: any) => one.steam), goals.map((one: any) => one.steam)];
    };
    const first = await call("POST", "/setup", { boards: [board("a", 7001), board("b", 7002)], goals: [goal("one", ["ACH_1"]), goal("two", ["ACH_2", "ACH_3"], levels), goal("none")] });
    expect(first).toMatchObject({ status: 200, body: { saved: true } });
    expect(first.body.boards[0].reads).toContain("leaderboard 7001");
    expect(first.body.goals[1].reads).toContain("`ACH_2` and `ACH_3`");
    expect(await now()).toEqual([[7001, 7002], [["ACH_1"], ["ACH_2", "ACH_3"], undefined]]);
    expect((await call("POST", "/setup", { complete: true, boards: [board("a"), board("b")], goals: [goal("one"), goal("two", undefined, levels), goal("none")] })).status).toBe(200);
    expect(await now()).toEqual([[7001, 7002], [["ACH_1"], ["ACH_2", "ACH_3"], undefined]]);
    // Two boards can change places in one save, and so can a board with entries.
    expect((await call("POST", "/events", { player: "u1", occurred_at: new Date().toISOString(), scores: [{ board: "a", score: 1 }] })).status).toBe(200);
    expect((await call("POST", "/setup", { boards: [board("a", 7002), board("b", 7001)], goals: [goal("one", null)] })).status).toBe(200);
    expect(await now()).toEqual([[7002, 7001], [undefined, ["ACH_2", "ACH_3"], undefined]]);
    const test = (await createTestApp(env, game.actor, game.app)) as App;
    expect((await appObject(env, test).setup()).boards!.map(({ steam }) => steam)).toEqual([7002, 7001]);
  });

  it("refuses what Steam cannot have", async () => {
    const call = await server(await made({ off: true }));
    expect((await call("POST", "/setup", { boards: [board("a", 7001)], goals: [goal("one", ["ACH_1"])] })).status).toBe(200);
    const refused: [string, object][] = [
      ["each day", { boards: [board("x", 1, { period: "day" })] }],
      ["the same leaderboard", { boards: [board("x", 7001)] }],
      ["twice in one save", { boards: [board("x", 5), board("y", 5)] }],
      ["0", { boards: [board("x", 0)] }],
      ["too large", { boards: [board("x", 2 ** 32)] }],
      ["for everyone", { goals: [goal("x", ["A"], { for: "everyone" })] }],
      ["more names than levels", { goals: [goal("x", ["A", "B"])] }],
      ["the same name twice", { goals: [goal("x", ["A", "A"], levels)] }],
      ["the name of another goal", { goals: [goal("x", ["ACH_1"])] }],
      ["a space", { goals: [goal("x", ["A B"])] }],
      ["too long", { goals: [goal("x", ["A".repeat(129)])] }],
      ["none", { goals: [goal("x", [])] }],
    ];
    for (const [name, body] of refused) expect(await call("POST", "/setup", body), name).toMatchObject({ status: 400, body: { error: "bad_request" } });
    expect((await call("POST", "/setup", { boards: [board("x", 2 ** 32 - 1, { period: "once", starts: "2027-01-01T00:00:00Z", ends: "2027-01-02T00:00:00Z" })], goals: [goal("x", ["A".repeat(128)])] })).status).toBe(200);
  });

  it("needs an owner or an admin on the pages and over MCP, and no agent sees a SteamID", async () => {
    const game = await made();
    const agent = new Agent();
    await agent.ask(game.ann);
    const use = async (tool: string, more: object = {}) => (await agent.use(tool, { app: game.app.id, ...more })).body;
    expect((await use("save_setup", { boards: [board("a", 7001)], goals: [goal("one", ["ACH_1"])] })).saved).toBe(true);
    await enter(game, true);
    const status = await use("get_status");
    expect(status).toMatchObject({ steam: { state: "on", linked: 1 }, players_need: expect.arrayContaining(["steam_sync"]) });
    const setup = await use("get_setup");
    expect([setup.boards[0].steam, setup.goals[0].steam]).toEqual([7001, ["ACH_1"]]);
    expect(JSON.stringify([status, setup])).not.toContain("7656119");

    await env.DB.prepare("UPDATE member SET role = 'member' WHERE workspace = ?").bind(game.actor.workspace).run();
    for (const body of [{ boards: [board("a", 7002)] }, { boards: [board("a", null)] }, { goals: [goal("one", null)] }, { goals: [goal("one", ["ACH_9"])] }]) expect((await use("save_setup", body)).error, JSON.stringify(body)).toBe("not_allowed");
    expect((await use("save_setup", { boards: [board("a", 7001, { title: "New" })], goals: [goal("one")] })).saved).toBe(true);
  });
});

describe("the yes and the no", () => {
  it("stores a SteamID only when the app is connected and the player said yes", async () => {
    const off = await made({ off: true });
    expect((await enter(off, true)).body.steam_sync).toBe(false);
    expect(await rows(off)).toEqual([]);
    const game = await made();
    expect((await enter(game)).body).not.toHaveProperty("steam_sync");
    expect(await rows(game)).toEqual([]);
    const { status, body } = await enter(game, true);
    expect([status, body.steam_sync]).toEqual([200, true]);
    const [row] = await rows(game);
    expect(row).toMatchObject({ steam: ONE, sent_json: "{}" });
    expect(row.due).not.toBeNull(); // The alarm looks what there is to send.
    expect(Math.abs(row.yes - Date.now())).toBeLessThan(60_000);
    expect((await enter(game)).body).not.toHaveProperty("steam_sync"); // Left out, it stays.
    expect((await enter(game, true)).body.steam_sync).toBe(true);
    expect(await rows(game)).toEqual([row]); // The first yes keeps its time.
    expect((await page(game)).body.linked).toBe(1);
    await sent(game);
    expect((await enter(game, false)).body.steam_sync).toBe(false);
    expect(await rows(game)).toEqual([]);
    expect(await gone(game)).toEqual(BOTH);
    const [line] = await rows(game, "steam_gone");
    expect(line.ends - line.due).toBe(STEAM_GONE_DAYS * DAY);
  });

  it("takes the field with Steam only", async () => {
    const game = await made();
    expect((await enter(game, "yes" as never)).body.error).toBe("bad_request");
    const { nonce } = await proof(game);
    expect((await pub(game, "POST", "/sign-in", { provider: "google", nonce, token: "a.b.c", steam_sync: true })).body.error).toBe("bad_request");
    const test = (await createTestApp(env, game.actor, game.app)) as App;
    const made_up = { ...game, app: test, key: ((await addPublicKey(env.DB, game.actor, test, { name: "game", origins: [] })) as { key: string }).key };
    expect((await enter(made_up, true, { token: "test:ann" })).body.steam_sync).toBe(false);
    expect(await rows(made_up)).toEqual([]);
  });

  it("lets the player read it and say no with their secret, in a closed app and over every limit", async () => {
    const game = await made();
    const { secret } = (await enter(game, true)).body;
    await sent(game);
    expect((await pub(game, "GET", "/player/steam", undefined, secret)).body).toEqual({ steam_sync: true });
    expect((await pub(game, "GET", "/player/steam", undefined, "sr_ps_wrong")).body.error).toBe("bad_player_secret");
    expect((await pub(game, "DELETE", "/player/steam", undefined, "sr_ps_wrong")).body.error).toBe("bad_player_secret");
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(game.app.id).run();
    await limitRows(game.app.id, 1);
    for (let i = 0; i < 2; i++) expect(await pub(game, "DELETE", "/player/steam", undefined, secret)).toEqual({ status: 200, body: { steam_sync: false } });
    expect([await rows(game), await gone(game)]).toEqual([[], BOTH]);
  });

  it("works from a server: a yes for its own player, and a no", async () => {
    const game = await made();
    const call = await server(game);
    await play(call);
    expect((await call("POST", "/players/u1/sign-ins", { ...(await proof(game)), steam_sync: true })).body).toMatchObject({ player: "u1", steam_sync: true });
    expect(await linked(game)).toEqual([{ id: "u1", steam: ONE }]);
    expect((await call("POST", "/sign-in", { ...(await proof(game)), steam_sync: false })).body).toMatchObject({ player: "u1", steam_sync: false });
    expect((await call("POST", "/sign-in", { ...(await proof(game)), steam_sync: true })).body).toMatchObject({ player: "u1", steam_sync: true });
    expect(await call("DELETE", "/players/u1/steam")).toEqual({ status: 200, body: { steam_sync: false } });
    expect(await call("DELETE", "/players/nobody/steam")).toMatchObject({ status: 404, body: { error: "no_player" } });
    expect(await rows(game)).toEqual([]);
    // Another tenant's key finds nobody.
    const stranger = await server(await made());
    await call("POST", "/sign-in", { ...(await proof(game)), steam_sync: true });
    expect((await stranger("DELETE", "/players/u1/steam")).status).toBe(404);
    expect(await linked(game)).toHaveLength(1);
  });

  it("stores nothing new about a player whom the developer only keeps, and a no still works", async () => {
    const game = await made();
    const call = await server(game);
    await play(call);
    await call("POST", "/players/u1/sign-ins", { ...(await proof(game)), steam_sync: true });
    await sent(game);
    await call("PUT", "/players/u1/restricted", { on: true });
    expect([await linked(game), await gone(game)]).toEqual([[{ id: "u1", steam: ONE }], []]); // Not asked to go only because of that.
    await call("DELETE", "/players/u1/steam");
    expect(await gone(game)).toEqual(BOTH);
    const again = await call("POST", "/sign-in", { ...(await proof(game)), steam_sync: true });
    expect(again.body.steam_sync ?? false).toBe(false);
    expect(await rows(game)).toEqual([]);
  });
});

describe("what happens to it with the player", () => {
  it("goes with the player, and their scores wait to come off", async () => {
    const game = await made();
    const { secret } = (await enter(game, true)).body;
    await sent(game);
    expect((await pub(game, "DELETE", "/player", undefined, secret)).status).toBe(200);
    expect([await rows(game), await gone(game)]).toEqual([[], BOTH]);
    expect(await rows(game, "player")).toEqual([]);
  });

  it("stops holding the SteamID two days later", async () => {
    const game = await made();
    await enter(game, true);
    await sent(game);
    await enter(game, false);
    const wait = (days: number) => {
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + days * DAY });
      return runInDurableObject(appObject(env, game.app), (object) => object.alarm());
    };
    await wait(1);
    expect(await gone(game)).toEqual(BOTH);
    await wait(1.5);
    expect(await gone(game)).toEqual([]);
  });

  it("goes with the Steam sign-in, and not with another one", async () => {
    const game = await made();
    const call = await server(game);
    await play(call);
    const { sign_ins } = (await call("POST", "/players/u1/sign-ins", { ...(await proof(game)), steam_sync: true })).body;
    await sent(game);
    await inside(game, (store) => store.change(store.now(), () => store.all("INSERT INTO joined_sign_in (id, player, provider, added) SELECT 'pl_other', player, 'google', 1 FROM steam_player")));
    await runInDurableObject(appObject(env, game.app), (object) => object.serverUnlink("u1", "pl_other"));
    expect(await linked(game)).toHaveLength(1);
    expect((await call("DELETE", `/players/u1/sign-ins/${sign_ins[0].id}`)).body.removed).toBe(1);
    expect([await rows(game), await gone(game)]).toEqual([[], BOTH]);
  });

  it("comes off Steam when the player is hidden, by whomever, and stays linked", async () => {
    for (const body of [{ from: "public" }, { from: "everyone" }, { from: "public", by_player: true }]) {
      const game = await made();
      const { player } = (await enter(game, true)).body;
      const call = await server(game);
      await sent(game);
      expect((await call("PUT", `/players/${player}/hidden`, body)).status).toBe(200);
      expect(await gone(game), JSON.stringify(body)).toEqual(BOTH);
      const [row] = await rows(game);
      expect(JSON.parse(row.sent_json)).toEqual({ boards: {}, goals: ["ACH_ONE"] });
    }
  });

  it("takes one entry off when the developer removes it", async () => {
    const game = await made();
    const call = await server(game);
    await call("POST", "/setup", { boards: [{ key: "a", title: "A", mode: "best", steam: 7001 }] });
    const { player } = (await enter(game, true)).body;
    await sent(game);
    const remove = async (query: string) => (await call("DELETE", `/players/${player}/entries?${query}`)).body.removed;
    await call("POST", "/events", { player, occurred_at: new Date().toISOString(), scores: [{ board: "a", score: 50 }] });
    expect([await remove("board=a&period=2026-01-01"), await gone(game)]).toEqual([0, []]); // Our board still has it, so Steam does too.
    expect([await remove("board=a"), await gone(game)]).toEqual([1, [[ONE, 7001]]]);
  });

  it("goes along in a merge, and the player keeps their own", async () => {
    const game = await made();
    const call = await server(game);
    const { player: first } = (await enter(game, true)).body;
    await sent(game, { 7001: 5 });
    await play(call);
    expect(first).not.toBe("u1");
    const join = async () => (await call("POST", "/players/u1/sign-ins", await proof(game))).status;
    expect(await join()).toBe(200);
    expect([await linked(game), await gone(game)]).toEqual([[{ id: "u1", steam: ONE }], []]);
    who = TWO;
    await enter(game, true);
    await inside(game, (store) => store.change(store.now(), () => store.all("UPDATE steam_player SET sent_json = '{\"boards\":{\"7002\":1}}' WHERE steam = ?", TWO)));
    expect(await join()).toBe(200);
    expect([await linked(game), await gone(game)]).toEqual([[{ id: "u1", steam: ONE }], [[TWO, 7002]]]);
  });

  it("belongs to one player: the newest proof has it, with what Steam has", async () => {
    const game = await made();
    const { player } = (await enter(game, true)).body;
    await sent(game);
    // The person's sign-in now opens another player.
    await inside(game, (store) => store.change(store.now(), () => store.all("UPDATE player SET external_id = 'old' WHERE external_id = ?", player)));
    const again = (await enter(game, true)).body;
    expect(await linked(game)).toEqual([{ id: again.player, steam: ONE }]);
    expect((await rows(game))[0].sent_json).toContain("7001");
    expect(await gone(game)).toEqual([]);
  });
});

describe("the copies", () => {
  it("has the SteamID in the copy of that one player, and nowhere else", async () => {
    const game = await made();
    const call = await server(game);
    const logged: string[] = [];
    for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...said) => void logged.push(said.map(String).join(" ")));
    const signed = await enter(game, true);
    const { player, secret } = signed.body;
    await sent(game);
    const steam_sync = { steam_id: ONE, yes_at: expect.any(String), leaderboards: [{ id: 7001, score: 50 }, { id: 7002, score: 9 }], achievements: ["ACH_ONE"] };
    expect((await call("GET", `/players/${player}`)).body.steam_sync).toEqual(steam_sync);
    expect((await pub(game, "GET", "/player", undefined, secret)).body.steam_sync).toEqual(steam_sync);
    // Where the scores go is the developer's: a player and a visitor hear nothing of it.
    const setup = { boards: [{ key: "a", title: "A", mode: "best", public: true, steam: 987654 }], goals: [{ key: "g", title: "G", steps: [{ on: "tap", count: 1 }], steam: ["ACH_SHOWN"] }] };
    expect((await call("POST", "/setup", setup)).body.saved).toBe(true);
    const shown = JSON.stringify([await call("GET", "/catalog"), await pub(game, "GET", "/catalog"), await pub(game, "GET", "/boards/a")]);
    expect(shown).toContain('"key":"g"');
    expect(shown).not.toMatch(/987654|ACH_SHOWN/);

    await backUp(env, Date.now());
    await runJob(env, "backup", Date.now());
    const files = await Promise.all((await env.BACKUPS.list()).objects.map(async ({ key }) => (await env.BACKUPS.get(key))!.text()));
    const lines: string[] = [];
    for (let from: string | null = null; ; ) {
      const part: { lines: string[]; next: string | null } = await appObject(env, game.app).exportPart(from);
      lines.push(...part.lines);
      if ((from = part.next) === null) break;
    }
    const studio: string[] = [];
    for await (const part of studioLines(env, { id: game.actor.workspace, name: "S" } as never) as AsyncIterable<string[] | string>) studio.push(...[part].flat());
    const everywhere = JSON.stringify([signed.body, files, lines, studio, logged, (await page(game)).body, (await call("GET", `/players/${player}/progress`)).body]);
    expect(files.length).toBeGreaterThan(0);
    expect(everywhere).toContain(player);
    expect(everywhere).not.toContain("7656119");
  });

  it("keeps who said yes over a restore, also who signed in after the copy, and brings back no one who said no", async () => {
    const game = await made();
    const call = await server(game);
    await call("POST", "/setup", { boards: [{ key: "a", title: "A", mode: "best", steam: 7001 }, { key: "b", title: "B", mode: "best", steam: 7002 }], goals: [{ key: "g", title: "G", steps: [{ on: "tap", count: 5 }], steam: ["ACH_1"] }] });
    const { player } = (await enter(game, true)).body;
    expect((await call("POST", "/events", { player, occurred_at: new Date().toISOString(), scores: [{ board: "a", score: 5 }] })).status).toBe(200);
    who = "76561197960287932";
    await enter(game, true); // Who says no after the copy.
    await backUp(env, Date.now());
    await enter(game, false);
    who = TWO;
    await enter(game, true); // Who came after the copy.
    await inside(game, (store) => store.change(store.now(), () => {
      store.all("UPDATE steam_player SET sent_json = '{\"boards\":{\"7001\":5}}'");
      store.all("INSERT INTO steam_gone (steam, board, due, ends) VALUES ('76561197960287933', 1, 0, ?)", Date.now() + DAY);
    }));
    await call("POST", "/setup", { boards: [{ key: "b", title: "B", mode: "best", steam: null }], goals: [{ key: "g", title: "G", steps: [{ on: "tap", count: 5 }], steam: null }] });
    await restoreApp(env, game.app, dateOf(Date.now()));

    expect(await linked(game)).toEqual([{ id: player, steam: ONE }, { id: expect.any(String), steam: TWO }]);
    // The second one has no result any more, so the alarm takes their score off Steam.
    expect((await rows(game)).map(({ sent_json, due }) => [sent_json.includes("7001"), due !== null])).toEqual([[true, true], [true, true]]);
    expect(await gone(game)).toEqual([["76561197960287933", 1]]);
    expect((await page(game)).body).toMatchObject({ state: "on", app_id: 480 });
    const { boards, goals } = (await call("GET", "/setup")).body;
    expect([boards.map((one: any) => one.steam), goals[0].steam]).toEqual([[7001, null], undefined]);
    expect(await runInDurableObject(appObject(env, game.app), (_, state) => [...state.storage.kv.list({ prefix: "restore" })])).toEqual([]);
  });

  it("goes on with the SteamIDs of the first try when a restore stopped, and forgets them when the app is disconnected meanwhile", async () => {
    const game = await made();
    await enter(game, true);
    const object = appObject(env, game.app);
    const lines = (await object.exportPart(null)).lines;
    for (const run of ["first", "second"]) await object.wipe(false, { run, written: [] });
    await object.restorePart(lines, "second");
    expect(await rows(game)).toEqual([]);
    await object.restorePart(['{"sweep":true}'], "second");
    expect(await linked(game)).toHaveLength(1);
    await object.wipe(false, { run: "third", written: [] });
    expect((await page(game, "DELETE")).body.state).toBe("off");
    await object.restorePart([...lines, '{"sweep":true}'], "third");
    expect(await rows(game)).toEqual([]);
  });
});

describe("the sending", () => {
  const board = (key: string, steam: number | null = 7001, extra: object = {}) => ({ key, title: "B", mode: "best", steam, ...extra });
  const goal = (steam: string[] | null, extra: object = {}) => ({ key: "g", title: "G", steps: [{ on: "tap", count: 1 }], steam, ...extra });
  const [SECOND, MINUTE, HOUR] = [1000, 60_000, 3_600_000];
  /** Some time later the alarm runs, until nothing is left for this moment. */
  const wake = async (game: Pick<Made, "app">, ms = 6 * SECOND) => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + ms });
    for (let i = 0; i < 4; i++) await runInDurableObject(appObject(env, game.app), (object) => object.alarm());
    // The clock of the test runtime can start an alarm of its own beside ours. It ends before anybody looks.
    await turns(25);
    await runInDurableObject(appObject(env, game.app), (object) => object.alarm());
  };
  const events = new WeakMap<object, number>();
  /** An event of the player, as a server sends it. */
  const event = async (game: Made, player: string, more: object, key = crypto.randomUUID()) => {
    events.set(game, (events.get(game) ?? 0) + 1);
    const said = await appObject(env, game.app).record({ player, key, at: Date.now() - 1000 + events.get(game)!, ...more } as never, LOTS);
    expect(said).not.toHaveProperty("refused");
    return said;
  };
  let version = 0;
  const score = (game: Made, player: string, n: number, on = "a", key?: string) => event(game, player, { scores: [{ board: on, score: n, ...(on === "b" && { version: ++version }) }] }, key);
  const tap = (game: Made, player: string, amount = 1) => event(game, player, { actions: [{ name: "tap", amount }] });
  const state = async (game: Made) => (await rows(game, "steam_state"))[0];
  /** An app with a board and a goal at Steam, and a player who said yes. Steam takes everything. */
  const linkedUp = async (setup: object = { boards: [board("a")], goals: [goal(["ACH_1"])] }) => {
    writes = fine;
    const game = await made();
    const call = await server(game);
    expect((await call("POST", "/setup", setup)).body.saved).toBe(true);
    const { player, secret } = (await enter(game, true)).body as { player: string; secret: string };
    return { game, call, player, secret };
  };
  const mails = () => {
    const sent: { to: string; subject: string; text: string }[] = [];
    vi.spyOn(env.EMAIL, "send").mockImplementation((async (mail: never) => void sent.push(mail)) as never);
    return sent;
  };
  const toSteam = (steam: string, n: number, on = 7001): Sent => ({ call: "score", leaderboardid: String(on), steamid: steam, score: String(n), scoremethod: "ForceUpdate" });
  const offSteam = (steam: string, on = 7001): Sent => ({ call: "remove", leaderboardid: String(on), steamid: steam });
  const what = async (game: Made) => JSON.parse((await rows(game))[0].sent_json);
  /** More players who said yes, each with a score of their own, without a sign-in for each. */
  const crowd = (game: Made, n: number) =>
    inside(game, (store) =>
      store.change(store.now(), () => {
        const [{ id }] = store.all<{ id: number }>("SELECT id FROM board WHERE key = 'a'") as [{ id: number }];
        for (let i = 0; i < n; i++) {
          const [{ number }] = store.all<{ number: number }>("INSERT INTO player (external_id, handle, last_day, created) VALUES (?, ?, ?, 1) RETURNING number", `many-${i}`, `handle-${i}`, dateOf(Date.now())) as [{ number: number }];
          store.all("INSERT INTO entry (player, board, period, score, tiebreak, occurred) VALUES (?, ?, '', ?, 0, 1)", number, id, 100 + i);
          store.all("INSERT INTO steam_player (player, steam, sign_in, yes, due) VALUES (?, ?, 'pl_x', 1, ?)", number, `7656119800000${String(i).padStart(4, "0")}`, Date.now());
        }
      }),
    );

  it("sends what stands a few seconds later, once, and the same event twice adds nothing", async () => {
    const { game, player } = await linkedUp();
    await score(game, player, 40);
    await score(game, player, 50, "a", "same");
    await score(game, player, 50, "a", "same");
    await tap(game, player);
    expect(calls).toEqual([]);
    expect((await page(game)).body).toMatchObject({ waiting: 1, calls_today: 0 });
    await wake(game);
    expect(calls).toEqual([{ call: "unlock", steamid: ONE, count: "1", "name[0]": "ACH_1", "value[0]": "1" }, toSteam(ONE, 50)]);
    expect(await what(game)).toEqual({ boards: { 7001: 50 }, goals: ["ACH_1"] });
    await score(game, player, 50, "a", "same");
    await score(game, player, 20); // Not the best.
    await tap(game, player);
    await wake(game);
    expect(calls).toHaveLength(2);
    expect((await page(game)).body).toMatchObject({ state: "on", linked: 1, waiting: 0, failed: 0, calls_today: 2 });
  });

  it("sends the number of the game on a board where less is better, a lower one too, and leaves out what Steam cannot hold", async () => {
    const { game, player } = await linkedUp({ boards: [board("a", 7001, { order: "low" }), board("b", 7002, { mode: "latest" }), board("c", 7003), board("d", null)] });
    for (const [on, n] of [["a", 9000], ["a", 8000], ["b", 5], ["b", -3], ["c", 2 ** 31], ["d", 1]] as const) await score(game, player, n, on);
    await wake(game);
    expect(calls).toEqual([toSteam(ONE, 8000), toSteam(ONE, -3, 7002)]);
    expect((await page(game)).body).toMatchObject({ too_large: 1, waiting: 0 });
    await appObject(env, game.app).removeEntry(player, "c", "");
    await score(game, player, 2 ** 31 - 1, "c");
    await wake(game);
    expect(calls.at(-1)).toEqual(toSteam(ONE, 2 ** 31 - 1, 7003));
    expect((await page(game)).body.too_large).toBe(0);
  });

  it("unlocks each level once, also of a goal that starts again, and never locks one", async () => {
    const { game, call, player } = await linkedUp({ goals: [goal(["L1", "L2"], { steps: [{ on: "tap", count: 3 }], levels: [1, 2, 3] })] });
    await tap(game, player, 3);
    await wake(game);
    expect(calls).toEqual([{ call: "unlock", steamid: ONE, count: "2", "name[0]": "L1", "value[0]": "1", "name[1]": "L2", "value[1]": "1" }]);
    expect((await call("DELETE", `/players/${player}/goals/g`)).status).toBeLessThan(500);
    await tap(game, player, 3);
    await wake(game);
    expect(calls).toHaveLength(1);
  });

  it("sends a change that comes during a call in the next round", async () => {
    const { game, player } = await linkedUp({ boards: [board("a")] });
    await score(game, player, 1);
    writes = async () => {
      if (calls.length === 1) await score(game, player, 2);
      return fine();
    };
    await wake(game, 6 * SECOND);
    expect(calls).toEqual([toSteam(ONE, 1)]);
    expect((await page(game)).body.waiting).toBe(1);
    await wake(game);
    expect(calls).toEqual([toSteam(ONE, 1), toSteam(ONE, 2)]);
  });

  it("takes a score off that was on its way when the player said no or was deleted", async () => {
    for (const path of ["/player/steam", "/player"]) {
      const { game, player, secret } = await linkedUp({ boards: [board("a")] });
      await score(game, player, 7);
      calls = [];
      writes = async (sent) => {
        if (sent.call === "score") expect((await pub(game, "DELETE", path, undefined, secret)).status).toBe(200);
        return fine();
      };
      await wake(game);
      expect(calls, path).toEqual([toSteam(ONE, 7), offSteam(ONE)]);
      expect([await rows(game), await gone(game)]).toEqual([[], []]);
    }
  });

  it("sends once when two wakes come at the same time", async () => {
    const { game, player } = await linkedUp({ boards: [board("a")] });
    await score(game, player, 7);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 6 * SECOND });
    writes = async () => (await new Promise((done) => setTimeout(done, 50)), fine());
    await runInDurableObject(appObject(env, game.app), (object) => Promise.all([object.alarm(), object.alarm(), object.alarm()]));
    expect(calls).toEqual([toSteam(ONE, 7)]);
    expect((await state(game)).calls).toBe(1);
  });

  it("does not know after a time-out, so it sends again, and a no takes the score off all the same", async () => {
    const { game, call, player } = await linkedUp({ boards: [board("a")] });
    await score(game, player, 7);
    writes = () => Promise.reject(new DOMException("The operation timed out", "TimeoutError"));
    await wake(game);
    expect(await what(game)).toEqual({ boards: { 7001: null }, goals: [] });
    expect((await call("GET", `/players/${player}`)).body.steam_sync.leaderboards).toEqual([{ id: 7001, score: null }]);
    writes = fine;
    calls = [];
    await wake(game, 10 * SECOND);
    expect(calls).toEqual([]); // One minute has not passed.
    await wake(game, 2 * MINUTE);
    expect(calls).toEqual([toSteam(ONE, 7)]);

    await score(game, player, 8);
    writes = () => Promise.reject(new DOMException("The operation timed out", "TimeoutError"));
    await wake(game);
    await call("DELETE", `/players/${player}/steam`);
    writes = fine;
    calls = [];
    await wake(game, 2 * MINUTE);
    expect(calls).toEqual([offSteam(ONE)]);
  });

  it("slows one player down who changes all the time, and lets the others go first", async () => {
    const { game, player } = await linkedUp({ boards: [board("a")] });
    for (let i = 1; i <= 10; i++) {
      await score(game, player, i);
      await wake(game);
    }
    expect(calls).toHaveLength(10);
    await score(game, player, 11);
    await wake(game, MINUTE);
    expect(calls).toHaveLength(10);
    await crowd(game, 1);
    calls = [];
    await wake(game, 10 * MINUTE);
    expect(calls).toEqual([toSteam("76561198000000000", 100), toSteam(ONE, 11)]);
    await inside(game, (store) => store.change(store.now(), () => store.all("UPDATE steam_player SET sends = 50 WHERE steam = ?", ONE)));
    await score(game, player, 12);
    const [row] = await rows(game);
    expect([row.due % DAY, row.due > Date.now(), row.often]).toEqual([0, true, 0]);
  });

  it("makes 20 calls in one wake, and gets to everybody", async () => {
    const { game } = await linkedUp({ boards: [board("a")] });
    await crowd(game, 45);
    let most = 0;
    let open = 0;
    writes = async () => {
      most = Math.max(most, ++open);
      await new Promise((done) => setTimeout(done, 2));
      return open--, fine();
    };
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 6 * SECOND });
    await runInDurableObject(appObject(env, game.app), (object) => object.alarm());
    expect(calls).toHaveLength(20);
    expect(most).toBe(6);
    await wake(game, SECOND);
    expect(calls).toHaveLength(45);
    expect(new Set(calls.map(({ steamid }) => steamid)).size).toBe(45);
  });

  it("makes 45 calls to the outside in one wake of the free plan, and what comes off Steam is among them", async () => {
    const { game, call } = await linkedUp({ boards: [board("a")] });
    expect((await call("POST", "/webhooks", { url: "https://hooks.example.com/in", events: ["goal.done"] })).status).toBe(200);
    const steam = vi.mocked(globalThis.fetch).getMockImplementation()!;
    let hooks = 0;
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => (String(input).startsWith("https://hooks.example.com") ? (hooks++, new Response("ok")) : steam(input, init)));
    asked = [];
    writes = fine;
    await crowd(game, 30);
    await runInDurableObject(appObject(env, game.app), async (object) => {
      const { store } = object;
      store.change(store.now(), () => {
        const [{ id }] = store.all<{ id: string }>("SELECT id FROM endpoint") as [{ id: string }];
        for (let i = 1; i <= 100; i++) store.all("INSERT INTO outbox (number, endpoint, kind, body, state, due, ends) VALUES (?, ?, 'goal.done', '{}', 'waiting', ?, ?)", 1000 + i, id, Date.now(), Date.now() + DAY);
        for (let i = 0; i < 12; i++) store.all("INSERT INTO steam_gone (steam, board, due, ends) VALUES (?, 7001, 0, ?)", `7656119800001${String(i).padStart(4, "0")}`, Date.now() + DAY);
      });
      const wakes: [number, number, number][] = [];
      for (let i = 0; i < 3; i++) {
        [hooks, calls] = [0, []];
        await object.alarm();
        wakes.push([hooks, ...(["remove", "score"] as const).map((kind) => calls.filter(({ call }) => call === kind).length)] as [number, number, number]);
      }
      // The scores wait until webhooks leave something, and then they take what is left, 20 at most.
      expect(wakes).toEqual([[33, 12, 0], [45, 0, 0], [22, 0, 20]]);
    });
  });

  it("does something for every part in one wake with the same 45 calls, whatever one of them breaks, and the rest in the next ones", async () => {
    const { game, call } = await linkedUp({
      boards: [board("a"), { key: "levels", title: "Levels", mode: "best", creations: true }],
      groups: [{ key: "city", title: "City", off: true }],
      creations: { contact: "https://game.example/report" },
      messages: {},
      rooms: [{ key: "duel", title: "Duel", seats: { least: 2, most: 2 }, moves: "free" }],
    });
    expect((await call("POST", "/webhooks", { url: "https://hooks.example.com/in", events: ["goal.done"] })).status).toBe(200);
    const steam = vi.mocked(globalThis.fetch).getMockImplementation()!;
    let [hooks, rings, waiting] = [0, 0, 30];
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => (String(input).startsWith("https://hooks.example.com") ? (hooks++, new Response("ok")) : steam(input, init)));
    asked = [];
    writes = fine;
    await crowd(game, 15);
    // As the part that rings on devices does it: one call from the budget for each.
    vi.spyOn(push, "pushDue").mockImplementation((_, now) => (waiting ? now : null));
    vi.spyOn(sender, "sendPush").mockImplementation(async (_env, _app, _store, calls) => {
      let went = 0;
      for (; waiting && calls.left > 0; went++) (calls.left--, waiting--, rings++);
      return went;
    });
    let [tries, news] = [0, true];
    vi.spyOn(inboxLife, "due").mockImplementation((_, now) => (news ? now : null));
    vi.spyOn(inboxLife, "work").mockImplementation(() => {
      if (tries++ === 0) throw new Error("made up");
      return Number(news) && ((news = false), 1);
    });
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    await runInDurableObject(appObject(env, game.app), async (object, state) => {
      const { store } = object;
      const n = (table: string) => store.all<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)[0]!.n;
      store.change(store.now(), () => {
        const [{ id }] = store.all<{ id: string }>("SELECT id FROM endpoint") as [{ id: string }];
        for (let i = 1; i <= 60; i++) store.all("INSERT INTO outbox (number, endpoint, kind, body, state, due, ends) VALUES (?, ?, 'goal.done', '{}', 'waiting', ?, ?)", 1000 + i, id, Date.now(), Date.now() + DAY);
        for (let i = 0; i < 12; i++) store.all("INSERT INTO steam_gone (steam, board, due, ends) VALUES (?, 7001, 0, ?)", `7656119800001${String(i).padStart(4, "0")}`, Date.now() + DAY);
        store.all("INSERT INTO grouped (player, kind, value) SELECT 1, id, 'lisbon' FROM extra WHERE kind = 'group'");
        store.all("UPDATE meta SET groups_left = 1");
        store.all("INSERT INTO creation_mark (player, code) VALUES (1, 'AAAAAAAA')");
        store.all("INSERT INTO creation_left (period, marks) VALUES ('AAAAAAAA.1', 1)");
        store.all("INSERT INTO timer (kind, ref, due) VALUES ('room', 'line close', 0)");
      });
      const wake = async () => {
        [hooks, rings, calls] = [0, 0, []];
        await object.alarm();
        return [hooks, rings, ...(["remove", "score"] as const).map((kind) => calls.filter(({ call }) => call === kind).length)];
      };
      const first = await wake();
      // 12 to take scores off Steam, and half of the rest for webhooks while something rings.
      expect(first).toEqual([16, 17, 12, 0]);
      expect([n("grouped"), n("creation_left"), store.all("SELECT 1 FROM timer WHERE kind = 'room'")]).toEqual([0, 0, []]);
      expect([tries, report.mock.calls.flat().join().match(/alarm_failed/g)?.length]).toEqual([1, 1]);
      expect(await state.storage.getAlarm()).toBeLessThanOrEqual(Date.now() + MINUTE);

      const all = [first];
      for (let i = 0; i < 6 && all.at(-1)!.some(Boolean); i++) all.push(await wake());
      for (const one of all) expect(one.reduce((sum, calls) => sum + calls, 0)).toBeLessThanOrEqual(45);
      expect([0, 1, 2, 3].map((i) => all.reduce((sum, one) => sum + one[i]!, 0))).toEqual([60, 30, 12, 15]); // Each once.
      expect([tries, news]).toEqual([1, true]);
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + HOUR + SECOND });
      await wake();
      expect([tries, news]).toEqual([2, false]);
    });
  });

  it("starts no call after 6 seconds, and a webhook that is due goes before", async () => {
    const { game, call, player } = await linkedUp({ boards: [board("a")], goals: [goal(null)] });
    expect((await call("POST", "/webhooks", { url: "https://hooks.example.com/in", events: ["goal.done"] })).status).toBe(200);
    await crowd(game, 30);
    const order: string[] = [];
    const steam = vi.mocked(globalThis.fetch).getMockImplementation()!;
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => (String(input).startsWith("https://hooks.example.com") ? (order.push("webhook"), new Response("ok")) : steam(input, init)));
    writes = async () => {
      order.push("steam");
      vi.setSystemTime(Date.now() + 3900);
      return fine();
    };
    await tap(game, player);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 6 * SECOND });
    const from = Date.now();
    await runInDurableObject(appObject(env, game.app), (object) => object.alarm());
    expect(order[0]).toBe("webhook");
    expect(order.length).toBeGreaterThan(2);
    expect(order.length).toBeLessThan(10); // One, and then at most six at once.
    expect(Date.now() - from).toBeGreaterThan(6 * SECOND);
    expect((await rows(game)).filter(({ due }) => due !== null).length).toBeGreaterThan(20); // They wait, and nothing failed.
  });

  it("counts on for a player who says no and yes in turn, or is deleted and comes back", async () => {
    for (const path of ["/player/steam", "/player"]) {
      const { game, player } = await linkedUp({ boards: [board("a")] });
      let secret = (await enter(game, true)).body.secret;
      calls = [];
      for (let i = 1; i <= 10; i++) {
        await score(game, player, i);
        await wake(game);
        expect((await pub(game, "DELETE", path, undefined, secret)).status).toBe(200);
        await wake(game);
        secret = (await enter({ ...game, ip: `10.8.${path.length}.${i}` }, true)).body.secret;
        vi.setSystemTime(Date.now() + 2 * SECOND); // An event from before the deletion counts for nobody.
      }
      expect(calls.map(({ call }) => call), path).toEqual(Array.from({ length: 10 }, () => ["score", "remove"]).flat());
      calls = [];
      await score(game, player, 11);
      expect(await rows(game)).toMatchObject([{ sends: 10, often: 1 }]);
      await wake(game, MINUTE);
      expect(calls).toEqual([]);
      await wake(game, 10 * MINUTE);
      expect(calls).toEqual([toSteam(ONE, 11)]);
      expect(JSON.stringify(await rows(game, "steam_count"))).not.toContain(ONE);
    }
  });

  it("counts a call too when the player says no while it is on its way", async () => {
    const { game, player, secret } = await linkedUp({ boards: [board("a")] });
    await score(game, player, 7);
    writes = async (sent) => {
      if (sent.call === "score") await pub(game, "DELETE", "/player/steam", undefined, secret);
      return fine();
    };
    await wake(game);
    expect(await rows(game, "steam_count")).toMatchObject([{ sends: 1 }]);
    await enter(game, true);
    expect(await rows(game)).toMatchObject([{ sends: 1 }]);
  });

  it("says no more that it is paused when the hour is over and nothing is left to send", async () => {
    const { game, call, player } = await linkedUp({ boards: [board("a")] });
    await score(game, player, 1);
    writes = () => new Response(null, { status: 429 });
    await wake(game);
    expect((await page(game)).body.state).toBe("paused");
    await call("DELETE", `/players/${player}/entries?board=a`);
    await inside(game, (store) => store.change(store.now(), () => store.all("DELETE FROM steam_gone")));
    await wake(game, 2 * HOUR);
    expect((await page(game)).body).toMatchObject({ state: "on", why: null, until: null });
  });

  it("lets go of the SteamID after two days by its own alarm, also while the key is refused or the share is used", async () => {
    for (const why of ["refused", "share"]) {
      const { game, call, player } = await linkedUp({ boards: [board("a")] });
      await score(game, player, 9);
      await wake(game);
      writes = () => new Response(null, { status: why === "refused" ? 403 : 500 });
      if (why === "refused") {
        await score(game, player, 10);
        await wake(game); // The pause of a day begins.
        await wake(game, HOUR);
      }
      await call("DELETE", `/players/${player}/steam`);
      const from = Date.now();
      for (let i = 0; i < 40 && (await gone(game)).length; i++) {
        if (why === "share") await inside(game, (store) => store.change(store.now(), () => store.all("UPDATE steam_state SET day = ?, gone_calls = 4000", dateOf(Date.now()))));
        const next = await runInDurableObject(appObject(env, game.app), (_, state) => state.storage.getAlarm());
        vi.useFakeTimers({ toFake: ["Date"], now: Math.max(next!, Date.now() + SECOND) });
        await runInDurableObject(appObject(env, game.app), (object) => object.alarm());
      }
      expect(await gone(game), why).toEqual([]);
      expect(Date.now() - from, why).toBeGreaterThan(47 * HOUR);
      expect(Date.now() - from, why).toBeLessThan(48 * HOUR + 5 * MINUTE);
      expect((await page(game)).body).toMatchObject({ removing: 0, not_removed: 1 });
    }
  });

  it("asks again after a no when Steam did not take off the score of a player who stayed linked", async () => {
    const { game, call, player } = await linkedUp({ boards: [board("a")] });
    await score(game, player, 9);
    await wake(game);
    writes = () => new Response(null, { status: 500 });
    await call("PUT", `/players/${player}/hidden`, { from: "public" });
    for (let i = 0; i < 9; i++) await wake(game, 6 * HOUR);
    expect([await gone(game), await what(game)]).toEqual([[], { boards: { 7001: null }, goals: [] }]);
    [writes, calls] = [fine, []];
    await call("DELETE", `/players/${player}/steam`);
    await wake(game);
    expect([calls, await rows(game), await gone(game)]).toEqual([[offSteam(ONE)], [], []]);
  });

  it("waits an hour with everything when Steam says that it is too much", async () => {
    const { game, call, player } = await linkedUp({ boards: [board("a")] });
    await crowd(game, 10);
    await score(game, player, 1);
    writes = () => new Response(null, { status: 429 });
    await wake(game);
    expect(calls).toHaveLength(1);
    expect((await page(game)).body).toMatchObject({ state: "paused", why: "steam_slow", waiting: 11, failed: 0 });
    await sent(game, { 7001: 1 });
    await call("DELETE", `/players/${player}/steam`);
    writes = fine;
    await wake(game, 50 * MINUTE);
    expect(calls).toHaveLength(1);
    await wake(game, 11 * MINUTE);
    expect((await page(game)).body).toMatchObject({ state: "on", why: null, until: null, waiting: 0, removing: 0 });
  });

  it("tells the owners once when Steam refuses the key, asks once a day, and goes on at once with a new key", async () => {
    const { game, player } = await linkedUp({ boards: [board("a")] });
    const post = mails();
    await crowd(game, 5);
    await score(game, player, 1);
    for (const status of [403, 401]) {
      writes = () => new Response(null, { status });
      await wake(game, DAY + MINUTE);
      expect((await page(game)).body).toMatchObject({ state: "paused", why: "steam_refused", waiting: 6, failed: 0 });
    }
    expect(calls).toHaveLength(2);
    expect(post.map(({ subject }) => subject)).toEqual(["Steam refuses the key of your app"]);
    expect(JSON.stringify(post)).not.toMatch(/7656119|0123456789abcdef/);
    writes = fine;
    await wake(game, HOUR);
    expect(calls).toHaveLength(2);
    expect(await saveSteamKey(env, game.actor, 480, KEY)).toBeNull();
    await wake(game, MINUTE);
    expect((await page(game)).body).toMatchObject({ state: "on", waiting: 0 });
    expect(calls).toHaveLength(8);
  });

  it("tells the owners once also when another wake comes while the mail is on its way", async () => {
    const { game, player } = await linkedUp({ boards: [board("a")] });
    await score(game, player, 1);
    let [mails, arrive] = [0, () => {}];
    const arrived = new Promise<void>((done) => (arrive = done));
    vi.spyOn(env.EMAIL, "send").mockImplementation((async () => (mails++, await arrived)) as never);
    writes = () => new Response(null, { status: 403 });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + MINUTE });
    await runInDurableObject(appObject(env, game.app), async (object) => {
      const first = object.alarm();
      while (!mails) await turns(1);
      const second = object.alarm();
      await turns(25);
      arrive();
      await Promise.all([first, second]);
    });
    expect(mails).toBe(1);
    await wake(game, HOUR);
    expect(mails).toBe(1);
  });

  it("gives up on one player whom Steam refuses, goes on with the others, and tries again after a change", async () => {
    for (const no of [() => new Response(null, { status: 400 }), () => Response.json({ result: { result: 8 } }), () => Response.json({ response: { result: "Failure" } }), () => Response.json({ response: { error: { errorcode: 3 } } })]) {
      const { game, player } = await linkedUp({ boards: [board("a")] });
      await crowd(game, 3);
      await score(game, player, 1);
      calls = [];
      writes = ({ steamid }) => (steamid === ONE ? no() : fine());
      await wake(game);
      await wake(game, DAY);
      expect(calls).toHaveLength(4);
      expect((await page(game)).body).toMatchObject({ state: "on", waiting: 0, failed: 1 });
      expect((await rows(game)).find(({ steam }) => steam === ONE)).toMatchObject({ sent_json: '{"boards":{},"goals":[]}', due: null });
      writes = fine;
      await score(game, player, 2);
      await wake(game);
      expect((await page(game)).body).toMatchObject({ waiting: 0, failed: 0 });
      expect(calls.at(-1)).toEqual(toSteam(ONE, 2));
    }
  });

  it("counts an answer that names no result as sent", async () => {
    for (const yes of [() => new Response(""), () => new Response("not json"), () => Response.json({}), () => Response.json({ response: { params: { result: "OK" } } })]) {
      const { game, player } = await linkedUp({ boards: [board("a")] });
      await score(game, player, 3);
      writes = yes;
      await wake(game);
      expect(await what(game)).toEqual({ boards: { 7001: 3 }, goals: [] });
    }
  });

  it("tries after 1, 5 and 30 minutes, 2, 6 and 24 hours, and then waits for a change", async () => {
    const { game, player } = await linkedUp({ boards: [board("a")] });
    await score(game, player, 1);
    writes = () => new Response(null, { status: 500 });
    await wake(game);
    for (const [i, wait] of [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR, 24 * HOUR].entries()) {
      expect(calls).toHaveLength(i + 1);
      const [row] = await rows(game);
      expect(row.tries).toBe(i + 1);
      expect(Math.abs(row.due - Date.now() - wait)).toBeLessThan(5 * SECOND);
      await wake(game, wait + SECOND);
    }
    expect((await page(game)).body).toMatchObject({ waiting: 0, failed: 1 });
    writes = fine;
    await wake(game, 3 * DAY);
    expect(calls).toHaveLength(7);
    await score(game, player, 2);
    await wake(game);
    expect(calls.at(-1)).toEqual(toSteam(ONE, 2));
    expect((await page(game)).body.failed).toBe(0);
  });

  it("deletes nothing while D1 is down", async () => {
    const { game, player } = await linkedUp({ boards: [board("a")] });
    await score(game, player, 1);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const prepare = env.DB.prepare.bind(env.DB);
    const down = vi.spyOn(env.DB, "prepare").mockImplementation((sql) => {
      if (sql.includes("steam_app")) throw new Error("D1 is down");
      return prepare(sql);
    });
    await wake(game);
    down.mockRestore();
    expect(calls).toEqual([]);
    expect(await linked(game)).toHaveLength(1);
    await wake(game, 2 * MINUTE);
    expect(calls).toEqual([toSteam(ONE, 1)]);
  });

  it("disconnects by itself when D1 has no key any more", async () => {
    const { game, player } = await linkedUp({ boards: [board("a")] });
    await score(game, player, 1);
    await env.DB.prepare("DELETE FROM steam_app WHERE workspace = ?").bind(game.actor.workspace).run();
    await wake(game);
    expect([calls, await rows(game), (await page(game)).body.state]).toEqual([[], [], "off"]);
  });

  it("takes scores off from a stopped app and over every limit, and sends none", async () => {
    const { game, call, player } = await linkedUp({ boards: [board("a")] });
    await score(game, player, 1);
    await wake(game);
    await crowd(game, 2);
    calls = [];
    await call("DELETE", `/players/${player}/steam`);
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(game.app.id).run();
    await limitRows(game.app.id, 1);
    await wake(game);
    expect(calls).toEqual([offSteam(ONE)]);
    expect((await page(game)).body).toMatchObject({ waiting: 2, removing: 0 });
    await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = ?").bind(game.app.id).run();
    await wake(game, 2 * HOUR);
    expect(calls).toHaveLength(1); // The limit still holds the scores.
    await limitRows(game.app.id, 1e6);
    await wake(game, DAY);
    expect(calls).toHaveLength(3);
  });

  it("removes first when a deleted player comes back at once", async () => {
    const { game, player, secret } = await linkedUp({ boards: [board("a")] });
    await score(game, player, 9);
    await wake(game);
    calls = [];
    writes = () => new Response(null, { status: 503 });
    await pub(game, "DELETE", "/player", undefined, secret);
    const again = (await enter(game, true)).body.player;
    vi.setSystemTime(Date.now() + 2 * SECOND);
    await score(game, again, 3);
    await wake(game);
    expect(calls.every(({ call }) => call === "remove")).toBe(true);
    writes = fine;
    calls = [];
    await wake(game, 10 * MINUTE);
    await wake(game, 10 * MINUTE);
    expect(calls).toEqual([offSteam(ONE), toSteam(ONE, 3)]);
    expect(await what(game)).toEqual({ boards: { 7001: 3 }, goals: [] });
  });

  it("follows a player who hides and comes back, and one whom the developer only keeps", async () => {
    const { game, call, player } = await linkedUp({ boards: [board("a")] });
    await score(game, player, 9);
    await wake(game);
    calls = [];
    for (const from of ["public", "everyone"]) {
      await call("PUT", `/players/${player}/hidden`, { from });
      await score(game, player, 10);
      await wake(game);
      expect(calls.splice(0), from).toEqual([offSteam(ONE)]);
      await score(game, player, 10);
      await wake(game, 10 * MINUTE);
      expect(calls.splice(0), `${from}, and stays off`).toEqual([]);
      await call("PUT", `/players/${player}/hidden`, { from: "nobody" });
      await wake(game);
      expect(calls.splice(0), from).toEqual([toSteam(ONE, 10)]);
    }
    await score(game, player, 12); // It waits when the developer restricts the player.
    await call("PUT", `/players/${player}/restricted`, { on: true });
    await wake(game);
    expect(calls).toEqual([]);
    await call("PUT", `/players/${player}/restricted`, { on: false });
    await score(game, player, 13);
    await wake(game);
    expect(calls).toEqual([toSteam(ONE, 13)]);
  });

  it("sends what stands when a board or a goal gets its place at Steam, and leaves the scores of one that loses it", async () => {
    const { game, call, player } = await linkedUp({ boards: [board("a", null)], goals: [goal(null)] });
    await crowd(game, 3);
    await score(game, player, 9);
    await tap(game, player);
    await wake(game);
    expect(calls).toEqual([]);
    await call("POST", "/setup", { boards: [board("a", 7001)], goals: [goal(["ACH_1"])] });
    await wake(game);
    await wake(game);
    expect(calls).toHaveLength(5);
    expect(calls).toContainEqual(toSteam(ONE, 9));
    expect((await state(game)).sweep).toBeNull();
    await call("POST", "/setup", { boards: [board("a", null)] });
    await wake(game);
    expect([calls.length, await gone(game)]).toEqual([5, []]);
  });

  it("sends everything once more when an admin asks for it", async () => {
    const { game, player } = await linkedUp();
    await score(game, player, 9);
    await tap(game, player);
    await wake(game);
    const first = calls.splice(0);
    expect(await page(game, "POST", "/again")).toEqual({ status: 200, body: { sending: true } });
    await wake(game, SECOND);
    await wake(game);
    expect(calls).toEqual(first);
    // Also one who waits for a later try, and one on whom we gave up.
    for (const status of [500, 400]) {
      writes = () => new Response(null, { status });
      await score(game, player, 1000 - status);
      await wake(game);
      writes = fine;
      calls = [];
      await page(game, "POST", "/again");
      await wake(game, SECOND);
      await wake(game);
      expect(calls).toContainEqual(toSteam(ONE, 1000 - status));
      expect((await page(game)).body).toMatchObject({ waiting: 0, failed: 0 });
    }
    await page(game, "DELETE");
    expect(await page(game, "POST", "/again")).toMatchObject({ status: 409, body: { error: "steam_not_connected" } });
  });

  it("keeps a share for removals when the calls of the day are used", async () => {
    const { game, call, player } = await linkedUp({ boards: [board("a")] });
    await score(game, player, 1);
    await wake(game);
    await crowd(game, 2);
    calls = [];
    await inside(game, (store) => store.change(store.now(), () => store.all("UPDATE steam_state SET day = ?, calls = 36000", dateOf(Date.now()))));
    await call("DELETE", `/players/${player}/steam`);
    await wake(game);
    expect(calls).toEqual([offSteam(ONE)]);
  });

  it("counts a removal that Steam did not take in two days, tells the owners without the SteamID, and forgets it", async () => {
    const { game, call, player } = await linkedUp({ boards: [board("a")] });
    const post = mails();
    await score(game, player, 1);
    await wake(game);
    writes = () => new Response(null, { status: 500 });
    await call("DELETE", `/players/${player}/steam`);
    for (let i = 0; i < 9; i++) await wake(game, 6 * HOUR);
    expect(await gone(game)).toEqual([]);
    expect((await page(game)).body).toMatchObject({ removing: 0, not_removed: 1 });
    expect(post.map(({ subject }) => subject)).toEqual(["Some scores may still be on Steam"]);
    expect(post[0]!.text).toContain("remove a score");
    expect(JSON.stringify(post)).not.toContain("7656119");
  });

  it("sends the scores of an older copy again after a restore", async () => {
    const { game, player } = await linkedUp({ boards: [board("a")] });
    await score(game, player, 5);
    await backUp(env, Date.now());
    await score(game, player, 8);
    await wake(game);
    calls = [];
    await restoreApp(env, game.app, dateOf(Date.now()));
    await wake(game);
    expect(calls).toEqual([toSteam(ONE, 5)]); // Our board has it again, and Steam follows.
  });

  describe("the goodbye", () => {
    const ready = async () => {
      const made = await linkedUp({ boards: [board("a")] });
      await score(made.game, made.player, 5);
      await wake(made.game);
      calls = [];
      return made;
    };
    const steamRow = (game: Made) => env.DB.prepare("SELECT app, closing FROM steam_app WHERE workspace = ?").bind(game.actor.workspace).first<{ app: string | null; closing: number | null }>();

    it("takes the scores off first, and then disconnects", async () => {
      const { game, player } = await ready();
      writes = () => new Response(null, { status: 503 });
      expect((await page(game, "DELETE", "", { take_off: "yes" })).body.error).toBe("bad_request");
      expect(await page(game, "DELETE", "", { take_off: true })).toMatchObject({ status: 200, body: { state: "leaving", app_id: 480, linked: 0, removing: 1, until: expect.any(String) } });
      expect((await page(game, "PUT", "", { app_id: 480 })).body.error).toBe("steam_leaving");
      expect((await page(game, "POST", "/again")).body.error).toBe("steam_leaving");
      expect((await enter(game, true)).body.steam_sync).toBe(false);
      await score(game, player, 6);
      writes = fine;
      await wake(game, 10 * MINUTE);
      expect(calls.at(-1)).toEqual(offSteam(ONE));
      expect(calls.every(({ call }) => call === "remove")).toBe(true);
      expect((await page(game)).body).toMatchObject({ state: "off", app_id: null, choices: [480] });
      expect(await rows(game, "steam_state")).toEqual([]);
    });

    it("ends after two days, or at once with a no, and says how many may still be there", async () => {
      const post = mails();
      const one = await ready();
      const two = await ready();
      writes = () => new Response(null, { status: 503 });
      for (const { game } of [one, two]) await page(game, "DELETE", "", { take_off: true });
      expect((await page(two.game, "DELETE")).body.state).toBe("off");
      expect(await gone(two.game)).toEqual([]);
      for (let i = 0; i < 9; i++) await wake(one.game, 6 * HOUR);
      expect((await page(one.game)).body.state).toBe("off");
      expect(await gone(one.game)).toEqual([]);
      expect(post.map(({ subject }) => subject)).toEqual(["Some scores may still be on Steam"]);
    });

    it("goes with the key of the studio, with the same question", async () => {
      const drop = (game: Made, body: object) => game.ann.open(`${SITE}/api/studios/${game.actor.workspace}/steam`, { method: "DELETE", headers: { Origin: SITE, "Content-Type": "application/json" }, body: JSON.stringify({ app_id: 480, ...body }) });
      const { game } = await ready();
      const uses = async (who = game.ann) => (await who.open(`${SITE}/api/studios/${game.actor.workspace}/steam`)).json();
      expect(await uses()).toEqual({ uses: [{ app_id: 480, app: game.app.id }] });
      const res = await drop(game, { take_off: true });
      expect([res.status, await res.json()]).toEqual([200, { steam: [] }]);
      expect(await uses()).toEqual({ uses: [{ app_id: 480, app: game.app.id }] }); // The key is gone, and the scores still come off.
      expect(await uses((await ready()).game.ann)).toMatchObject({ error: "no_workspace" });
      calls = [];
      expect((await enter(game)).status).not.toBe(200); // No sign-in uses it any more.
      await wake(game);
      expect(calls).toEqual([offSteam(ONE)]);
      expect([await steamRow(game), (await page(game)).body.state, await uses()]).toEqual([null, "off", { uses: [] }]);
      const other = await ready();
      expect((await drop(other.game, {})).status).toBe(200);
      await wake(other.game);
      expect([calls, await steamRow(other.game), await rows(other.game)]).toEqual([[], null, []]);
    });

    it("is refused while a backup is being loaded, also in an app that was stopped meanwhile, and nothing is marked", async () => {
      const { game } = await ready();
      const remove = async (path: string, body: object) => said(await game.ann.open(`${SITE}/api/${path}`, { method: "DELETE", headers: { Origin: SITE, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
      const { name } = (await env.DB.prepare("SELECT name FROM workspace WHERE id = ?").bind(game.actor.workspace).first<{ name: string }>())!;
      const [app, studio] = [`apps/${game.app.id}`, `studios/${game.actor.workspace}`];
      await appObject(env, game.app).wipe(false, { run: "one", written: [] });
      for (const status of ["restoring", "suspended"]) {
        await env.DB.prepare("UPDATE app SET status = ? WHERE id = ?").bind(status, game.app.id).run();
        for (const [path, body] of [[app, { name: game.app.name }], [studio, { name }], [`${app}/steam`, {}], [`${studio}/steam`, { app_id: 480 }]] as const)
          expect(await remove(path, { ...body, take_off: true }), `${status} ${path}`).toMatchObject({ status: 503, body: { error: "closed_for_now" } });
        expect(await env.DB.prepare("SELECT status, state FROM app JOIN workspace w ON w.id = workspace WHERE app.id = ?").bind(game.app.id).first()).toEqual({ status, state: "active" });
        expect(await steamRow(game)).toEqual({ app: game.app.id, closing: null });
      }
      // Nor while a suspended app stands at an earlier minute. Its object does not say it then.
      await appObject(env, game.app).wipe();
      await env.DB.prepare("UPDATE app SET rewound_json = '{}' WHERE id = ?").bind(game.app.id).run();
      expect((await remove(app, { name: game.app.name, take_off: true })).status).toBe(503);
      await env.DB.prepare("UPDATE app SET rewound_json = NULL WHERE id = ?").bind(game.app.id).run();
      expect((await remove(app, { name: game.app.name })).body).toEqual({ deleted: true }); // Without the question it goes.
      expect(calls).toEqual([]);
    });

    it("comes before the deletion of an app and of a studio, which is closed at once", async () => {
      const app = (game: Made) => env.DB.prepare("SELECT status FROM app WHERE id = ?").bind(game.app.id).first<string>("status");
      const remove = (game: Made, path: string, body: object) => game.ann.open(`${SITE}/api/${path}`, { method: "DELETE", headers: { Origin: SITE, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const studio = (game: Made) => env.DB.prepare("SELECT name, state FROM workspace WHERE id = ?").bind(game.actor.workspace).first<{ name: string; state: string }>();
      for (const what of ["app", "studio"] as const) {
        const { game } = await ready();
        const path = what === "app" ? `apps/${game.app.id}` : `studios/${game.actor.workspace}`;
        const name = what === "app" ? game.app.name : (await studio(game))!.name;
        expect((await remove(game, path, { name, take_off: true })).status, what).toBe(200);
        expect(await app(game)).toBe("deleting");
        expect(await runJob(env, "goodbyes", Date.now())).toBe(true);
        expect(await app(game)).toBe("deleting"); // It waits.
        expect(await runJob(env, "finish_deletions", Date.now())).toBe(true);
        expect(await app(game)).toBe("deleting");
        await wake(game);
        expect(calls).toEqual([offSteam(ONE)]);
        expect(await runJob(env, "goodbyes", Date.now())).toBe(true);
        expect([await app(game), await steamRow(game)]).toEqual([null, what === "app" ? { app: null, closing: null } : null]);
        if (what === "studio") expect(await studio(game)).toBeNull();

        const other = await ready();
        const at = what === "app" ? `apps/${other.game.app.id}` : `studios/${other.game.actor.workspace}`;
        expect((await remove(other.game, at, { name: what === "app" ? other.game.app.name : (await studio(other.game))!.name })).status).toBe(200);
        expect([calls, await app(other.game)]).toEqual([[], null]); // At once, and what is on Steam stays there.
      }
    });

    it("holds up no deletion for longer than two days, also when the app never woke", async () => {
      const { game } = await ready();
      const status = () => env.DB.prepare("SELECT status FROM app WHERE id = ?").bind(game.app.id).first<string>("status");
      await game.ann.open(`${SITE}/api/apps/${game.app.id}`, { method: "DELETE", headers: { Origin: SITE, "Content-Type": "application/json" }, body: JSON.stringify({ name: game.app.name, take_off: true }) });
      await runInDurableObject(appObject(env, game.app), (_, state) => state.storage.deleteAlarm());
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 47 * HOUR });
      await runJob(env, "finish_deletions", Date.now());
      expect(await status()).toBe("deleting");
      vi.setSystemTime(Date.now() + 2 * HOUR);
      await runJob(env, "finish_deletions", Date.now());
      expect([await status(), calls]).toEqual([null, []]);
    });
  });
});

describe("what it costs", () => {
  it("adds nothing to an event or a sign-in of an app without it, and a few rows to those of one with it", async () => {
    /** The smaller one of two runs: now and then an object also tells D1 what it used. */
    const cost = async (game: Made, run: (i: number) => Promise<unknown>, times = 2) => {
      const count = () => inside(game, (store) => ({ read: store.rowsRead, written: store.today(store.now()).rows_written }));
      const runs: { read: number; written: number }[] = [];
      for (let i = 0; i < times; i++) {
        await runInDurableObject(appObject(env, game.app), (_, state) => state.storage.deleteAlarm()); // On a slow machine it would come in between.
        const before = await count();
        await run(i);
        const after = await count();
        runs.push({ read: after.read - before.read, written: after.written - before.written });
      }
      return runs.sort((a, b) => a.read - b.read)[0]!;
    };
    const [off, on] = [await made({ off: true }), await made()];
    const measured: Record<string, { read: number; written: number }>[] = [];
    for (const [game, yes] of [[off, undefined], [on, true]] as const) {
      expect((await (await server(game))("POST", "/setup", { boards: [{ key: "a", title: "A", mode: "best", steam: 7001 }] })).body.saved).toBe(true);
      const { player } = (await enter(game, yes)).body;
      const record = async (key: string, score: number) => expect(await appObject(env, game.app).record({ player, key, at: Date.now(), scores: [{ board: "a", score }] } as never, LOTS)).not.toHaveProperty("refused");
      await record("k1", 1);
      measured.push({ event: await cost(game, (i) => record(`k2${i}`, 2 + i)), "sign-in": await cost(game, () => enter(game)) });
    }
    // An app without it asks no row whether something waits for Steam, and one that is connected later finds out.
    const looks = (store: Store) => {
      const before = store.rowsRead;
      const due = steamDue(store, Date.now(), { all: 0, scores: 0 });
      return [store.rowsRead - before, due.score !== null];
    };
    expect([await inside(off, looks), (await inside(on, looks))[1]]).toEqual([[0, false], true]);
    const more = (one: { read: number; written: number }) => ({ ...one, read: one.read + 4 }); // When the alarm has to send something.
    expect(measured[1]).toEqual({ event: more(measured[0]!.event!), "sign-in": more(measured[0]!["sign-in"]!) });
    const { read, written } = await cost(on, () => enter(on, true)); // The same yes again: a few reads, and no row more.
    expect([read - measured[1]!["sign-in"]!.read, written]).toEqual([4, measured[1]!["sign-in"]!.written]);

    // The first change after everything arrived marks the player, which writes 3 rows with the index. Sending it writes 4 more: the player again, and the counts of the day.
    writes = fine;
    const alarm = () => runInDurableObject(appObject(env, on.app), (object) => object.alarm());
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 6000 });
    for (let i = 0; i < 3; i++) await alarm();
    expect((await rows(on))[0].due).toBeNull();
    const player = (await linked(on))[0]!.id;
    const record = (n: number) => appObject(env, on.app).record({ player, key: `n${n}`, at: Date.now() + n, scores: [{ board: "a", score: 10 + n }] } as never, LOTS);
    const [marks, waits] = [await cost(on, () => record(1), 1), await cost(on, (i) => record(2 + i))];
    vi.setSystemTime(Date.now() + 6000);
    const sending = await cost(on, alarm, 1);
    expect(calls).toHaveLength(2);
    expect([marks.written - waits.written, sending.written]).toEqual([3, 4]);
  });
});
