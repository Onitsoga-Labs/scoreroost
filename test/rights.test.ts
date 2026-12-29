import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppObject, appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { exportPart, restorePart } from "../worker/app-object/export";
import { AWAY, type Store } from "../worker/app-object/store";
import { type Actor, createApp, opensUp } from "../worker/apps";
import { TIMES } from "../worker/end-dates";
import { report } from "../worker/report";
import { event as eventSchema, setup, webhook } from "../worker/schemas";
import { Person, liveApp, madeStudio } from "./agent";
import { limitRows, room } from "./room";

/* What a player has a right to, whatever became of the app, and what the developer may set about how long things stay. */
const DAY = 86_400_000;
const LOTS = room(1e9);
const ask = async (path: string, init: RequestInit = {}) => {
  const res = await exports.default.fetch(`https://scoreroost.test${path}`, init);
  const text = await res.text();
  return { status: res.status, cache: res.headers.get("Cache-Control"), body: (text ? JSON.parse(text) : null) as any };
};
async function newApp(workspace: string) {
  await madeStudio(workspace);
  const who: Actor = { user: `owner of ${workspace}`, workspace, role: "owner" };
  return liveApp(who);
}
type Made = Awaited<ReturnType<typeof newApp>>;
const send = ({ secret }: Made, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  ask(`/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
let keys = 0;
const sendEvent = (made: Made, player: string, more: object = {}) => send(made, "POST", "/events", { player, occurred_at: new Date().toISOString(), actions: [{ name: "go" }], ...more }, { "Idempotency-Key": `e${++keys}` });
const gone = (made: Made, player: string) => send(made, "DELETE", `/players/${player}?occurred_at=${new Date().toISOString()}`);
const game = ({ key }: Made, method: string, path: string, secret: string, body?: unknown) => ask(`/v1/public/${key}${path}`, { method, headers: { Authorization: `Bearer ${secret}` }, body: body === undefined ? undefined : JSON.stringify(body) });
const inside = <T>(made: Made, run: (store: Store) => T) => runInDurableObject(appObject(env, made.app), ({ store }) => run(store) as any) as Promise<T>;
const errorOf = ({ body }: { body: any }) => body?.error;
const TAP = { key: "tap", title: "Tap", on: "go", do: [{ add: "taps", amount: 1 }] };
const OPEN = { key: "arcade", title: "Arcade", mode: "best", most: 1000, run_code: true, least_seconds: 5, unchecked: true };
/** An app with a guest of the game, and two players of the server. */
async function whole(name: string) {
  const made = await newApp(name);
  expect(await send(made, "POST", "/setup", { boards: [OPEN], feedback: true, saves: { from: "game" }, counters: [{ key: "taps", title: "Taps" }], rules: [TAP] })).toMatchObject({ status: 200 });
  for (const player of ["p", "q"]) expect((await sendEvent(made, player)).status).toBe(200);
  const guest = (await ask(`/v1/public/${made.key}/players`, { method: "POST", body: "{}" })).body as { player: string; secret: string };
  return { ...made, guest };
}
const copyAll = (store: Store) => {
  const all: string[] = [];
  for (let next: string | null = null; ; ) {
    const piece: { lines: string[]; next: string | null } = exportPart(store, next);
    all.push(...piece.lines);
    if ((next = piece.next) === null) return all;
  }
};
const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
afterEach(() => void vi.restoreAllMocks());

describe("the rights of a player when the app is closed", () => {
  /** Each right passes, each yes gets the same refusal as any other call. */
  const holds = async (made: Awaited<ReturnType<typeof whole>>, why: string) => {
    const { guest } = made;
    expect(errorOf(await sendEvent(made, "p")), why).toBe(why);
    for (const [path, no, yes] of [["segments", { on: false }, { on: true }], ["studio", { on: false }, { on: true }], ["hidden", { from: "everyone" }, { from: "nobody" }], ["restricted", { on: true }, { on: false }]] as const) {
      expect([path, (await send(made, "PUT", `/players/p/${path}`, no)).status]).toEqual([path, 200]);
      expect([path, errorOf(await send(made, "PUT", `/players/p/${path}`, yes))]).toEqual([path, why]);
    }
    expect((await send(made, "GET", "/players/p")).body).toMatchObject({ no_segments: true, hidden: "everyone", restricted_since: expect.any(String) });
    for (const path of ["feedback", "saves"]) expect((await send(made, "GET", `/players/p/${path}`)).status).toBe(200);
    expect((await gone(made, "p")).body).toMatchObject({ deleted: true });

    expect((await game(made, "PUT", "/player/segments", guest.secret, { on: false })).status).toBe(200);
    expect(errorOf(await game(made, "PUT", "/player/segments", guest.secret, { on: true }))).toBe(why);
    expect(errorOf(await game(made, "POST", "/runs", guest.secret, { board: "arcade" }))).toBe(why);
    expect((await game(made, "GET", "/player", guest.secret)).body).toMatchObject({ player: guest.player, no_segments: true });
    expect((await game(made, "DELETE", "/player", guest.secret)).body).toEqual({ deleted: true });
  };

  it("hold in an app and in a studio that we stopped", async () => {
    const app = await whole("r-stopped");
    await run("UPDATE app SET status = 'suspended' WHERE id = ?", app.app.id);
    await holds(app, "suspended");
    const studio = await whole("r-frozen");
    await run("UPDATE workspace SET frozen = 1 WHERE id = 'r-frozen'");
    await holds(studio, "suspended");
  });

  it("hold when new data is stopped, and after the end of the service", async () => {
    const off = await whole("r-intake");
    await run("INSERT INTO ops_setting (name, value) VALUES ('intake', 'off') ON CONFLICT DO UPDATE SET value = 'off'");
    await holds(off, "closed_for_now");
    await run("DELETE FROM ops_setting WHERE name = 'intake'");
    const over = await whole("r-over");
    await run("INSERT INTO ops_setting (name, value) VALUES ('last_day', '2020-01-01')");
    await holds(over, "service_ended");
    await run("DELETE FROM ops_setting WHERE name = 'last_day'");
  });

  it("wait while a backup is loaded, also in a frozen studio and in an app that was suspended before", async () => {
    const made = await whole("r-loading");
    const all = async () => [errorOf(await gone(made, "p")), errorOf(await send(made, "GET", "/players/p")), errorOf(await game(made, "DELETE", "/player", made.guest.secret)), errorOf(await send(made, "PUT", "/players/p/segments", { on: false }))];
    await run("UPDATE app SET status = 'restoring' WHERE id = ?", made.app.id);
    expect(await all()).toEqual(Array(4).fill("closed_for_now"));
    await run("UPDATE workspace SET frozen = 1 WHERE id = 'r-loading'");
    expect(await all()).toEqual(Array(4).fill("closed_for_now"));
    await run("UPDATE workspace SET frozen = NULL WHERE id = 'r-loading'");
    await run("UPDATE app SET status = 'suspended' WHERE id = ?", made.app.id);
    await runInDurableObject(appObject(env, made.app), async (object) => {
      await object.wipe();
      restorePart(object.store, ['{"hold":true}'], Date.now());
    });
    expect(await all()).toEqual(Array(4).fill("closed_for_now"));
  });

  it("keep the limits: what takes away passes a full one, and a yes does not", async () => {
    const made = await whole("r-full");
    await limitRows(made.app.id, 0);
    expect((await send(made, "PUT", "/players/p/restricted", { on: true })).body).toEqual({ restricted: true });
    expect(errorOf(await send(made, "PUT", "/players/p/restricted", { on: false }))).toBe("over_budget");
    expect((await gone(made, "p")).body).toMatchObject({ deleted: true });
    await run("UPDATE app SET limits_json = NULL, status = 'suspended' WHERE id = ?", made.app.id);
    vi.spyOn(env.LIMIT_PLAYER, "limit").mockResolvedValue({ success: false });
    expect(errorOf(await game(made, "GET", "/player", made.guest.secret))).toBe("slow_down");
  });

  it("never show a player to more people while the app is closed", async () => {
    const made = await whole("r-wider");
    await run("UPDATE app SET status = 'suspended' WHERE id = ?", made.app.id);
    const hide = (from: string) => send(made, "PUT", "/players/p/hidden", { from });
    expect((await hide("public")).body).toEqual({ hidden: "public" });
    expect((await hide("everyone")).body).toEqual({ hidden: "everyone" });
    expect(errorOf(await hide("public"))).toBe("suspended");
    expect((await send(made, "GET", "/players/p")).body.hidden).toBe("everyone");
  });

  it("do not wake a closed app for a stranger without room", async () => {
    const made = await whole("r-junk");
    await run("UPDATE app SET status = 'suspended' WHERE id = ?", made.app.id);
    const woke = vi.spyOn(AppObject.prototype, "halfRestored");
    expect(errorOf(await game(made, "GET", "/player", "junk"))).toBe("bad_player_secret");
    expect(woke).toHaveBeenCalledTimes(1);
    vi.spyOn(env.LIMIT_VISITOR, "limit").mockResolvedValue({ success: false });
    expect(errorOf(await game(made, "GET", "/player", "junk"))).toBe("slow_down");
    expect(woke).toHaveBeenCalledTimes(1);
  });

  it("let a person whose studio is frozen do what a player has a right to, and nothing else", async () => {
    const ann = new Person("rights-ann@scoreroost.test");
    await ann.signIn();
    const studio = (await env.DB.prepare("SELECT workspace FROM member JOIN user ON user.id = member.user WHERE email = ?").bind(ann.email).first<string>("workspace"))!;
    const app = (await (await ann.post("/api/apps", { name: "Game", workspace: studio })).json()) as any;
    const place = { id: app.id, jurisdiction: "eu" as const };
    await appObject(env, place).record({ player: "p", key: "1", at: Date.now(), actions: [{ name: "go", amount: 1 }], scores: [] }, LOTS);
    const post = async (path: string, body: object) => (await ann.post(`/api/apps/${app.id}/players/${path}`, body)).status;
    await run("UPDATE workspace SET frozen = 1 WHERE id = ?", studio);
    expect([await post("find", { player: "p" }), await post("copy", { player: "p" }), await post("hidden", { player: "p", from: "everyone" })]).toEqual([200, 200, 403]);
    // To restrict takes away, and to lift it is a yes.
    const lift = async () => (await ann.post(`/api/apps/${app.id}/players/restricted`, { player: "p", on: false })).json();
    expect([await post("restricted", { player: "p", on: true }), await post("end-secrets", { player: "p" })]).toEqual([200, 200]);
    expect(await lift()).toMatchObject({ error: "studio_frozen" });
    await run("UPDATE workspace SET frozen = NULL WHERE id = ?", studio);
    await run("UPDATE app SET status = 'suspended' WHERE id = ?", app.id);
    expect(await lift()).toMatchObject({ error: "suspended" });
    expect(await appObject(env, place).player("p")).toHaveProperty("restricted_since");
    // While the app is restored, also one that was suspended before, the page takes no mark that the restore would lose.
    const marks = async () => [await post("restricted", { player: "p", on: true }), await post("end-secrets", { player: "p" })];
    expect(await marks()).toEqual([200, 200]);
    await env.BACKUPS.put(`apps/${app.id}/before-restore-2026-12-24T01-02-03-004Z.unfinished`, "[]");
    expect(await marks()).toEqual([503, 503]);
    await env.BACKUPS.delete(`apps/${app.id}/before-restore-2026-12-24T01-02-03-004Z.unfinished`);
    await run("UPDATE app SET status = 'restoring' WHERE id = ?", app.id);
    expect(await marks()).toEqual([503, 503]);
    await run("UPDATE app SET status = 'live' WHERE id = ?", app.id);
    await run("UPDATE workspace SET frozen = 1 WHERE id = ?", studio);
    await run("UPDATE app SET status = 'restoring' WHERE id = ?", app.id);
    expect(await post("find", { player: "p" })).toBe(403);
    await run("UPDATE app SET status = 'live' WHERE id = ?", app.id);
    expect(await post("delete", { player: "p" })).toBe(200);
    expect(await appObject(env, place).player("p")).toBe(null);
  });

  it("wait while the app stands at an earlier minute, on the pages and for a game, and nobody reads it then", async () => {
    const ann = new Person("rights-away@scoreroost.test");
    await ann.signIn();
    const { user, workspace } = (await env.DB.prepare("SELECT user, workspace FROM member JOIN user ON user.id = member.user WHERE email = ?").bind(ann.email).first<{ user: string; workspace: string }>())!;
    const made = await liveApp({ user, workspace, role: "owner" });
    const guest = (await ask(`/v1/public/${made.key}/players`, { method: "POST", body: "{}" })).body as { secret: string };
    await run("UPDATE app SET rewound_json = '{}' WHERE id = ?", made.app.id);
    const at = `/api/apps/${made.app.id}`;
    const post = async (path: string, body: object) => (await ann.post(at + path, body)).status;
    const get = async (path: string) => (await ann.open(`https://scoreroost.test${at}${path}`)).status;
    for (const status of ["restoring", "suspended"]) {
      await run("UPDATE app SET status = ? WHERE id = ?", status, made.app.id);
      for (const [path, body] of [["/players/find", { player: "p" }], ["/players/delete", { player: "p" }], ["/players/copy", { player: "p" }], ["/webhooks/remove", { id: "x" }], ["/webhooks/secret", { id: "x" }]] as const) expect([status, path, await post(path, body)]).toEqual([status, path, 503]);
      for (const path of ["/boards/arcade/csv", "/boards/arcade/top", "/feedback", "/players/reported", "/events/csv", "/webhooks", "/setup", "/export"]) expect([status, path, await get(path)]).toEqual([status, path, 503]);
      // The page of the app opens, and a key can be stopped.
      for (const path of ["", "/limits", "/public-keys"]) expect([status, path, await get(path)]).toEqual([status, path, 200]);
      expect(await post("/keys/revoke", { name: "none", prefix: "sr_sk_aaaaaa" })).toBe(404);
      expect(await ask(`/v1/public/${made.key}/player`, { method: "DELETE", headers: { Authorization: `Bearer ${guest.secret}` } })).toMatchObject({ status: 503, body: { error: "closed_for_now" } });
    }
    await run("UPDATE app SET status = 'live', rewound_json = NULL WHERE id = ?", made.app.id);
    expect(await get("/webhooks")).toBe(200);
  });

  it("are told to come again when the app left after the key was read", async () => {
    const made = await newApp("r-left");
    vi.spyOn(AppObject.prototype, "erase").mockRejectedValue(new Error(AWAY));
    const res = await exports.default.fetch(`https://scoreroost.test/v1/players/p?occurred_at=${new Date().toISOString()}`, { method: "DELETE", headers: { Authorization: `Bearer ${made.secret}` } });
    expect([res.status, res.headers.get("Retry-After"), ((await res.json()) as { error: string }).error]).toEqual([503, "300", "closed_for_now"]);
  });

  it("give a person whom we stopped nothing in a studio of somebody else, and the rights of players in their own", async () => {
    const bea = new Person("rights-bea@scoreroost.test");
    await bea.signIn();
    const { user, workspace: own } = (await env.DB.prepare("SELECT user, workspace FROM member JOIN user ON user.id = member.user WHERE email = ?").bind(bea.email).first<{ user: string; workspace: string }>())!;
    const other = await whole("r-not-hers");
    await run("INSERT INTO member VALUES ('r-not-hers', ?, 'admin', 0)", user);
    const mine = (await createApp(env.DB, { user, workspace: own, role: "owner" }, "Mine"))!;
    await appObject(env, mine).record({ player: "p", key: "1", at: Date.now(), actions: [{ name: "go", amount: 1 }], scores: [] }, LOTS);
    const calls = [["find", {}], ["copy", {}], ["restricted", { on: true }], ["end-secrets", {}], ["delete", {}]] as const;
    const all = (app: string) => Promise.all(calls.map(async ([path, more]) => (await bea.post(`/api/apps/${app}/players/${path}`, { player: "p", ...more })).status));
    await run("INSERT INTO frozen_person (user, created) VALUES (?, 1)", user);
    expect(await all(other.app.id)).toEqual(Array(5).fill(403));
    expect(await appObject(env, other.app).player("p")).not.toBe(null);
    for (const [path, more] of calls) expect([path, (await bea.post(`/api/apps/${mine.id}/players/${path}`, { player: "p", ...more })).status]).toEqual([path, 200]);
  });
});

describe("a player's own copy", () => {
  it("is what the developer gets, is never cached, and opens to their secret only", async () => {
    const made = await whole("r-copy");
    const { guest } = made;
    await send(made, "PUT", `/players/${guest.player}/hidden`, { from: "public" });
    const own = await game(made, "GET", "/player", guest.secret);
    const theirs = await send(made, "GET", `/players/${guest.player}`);
    expect([own.status, own.cache, theirs.cache]).toEqual([200, "no-store", "no-store"]);
    expect(own.body).toEqual(theirs.body);
    expect(own.body.hidden).toBe("public");
    const { token } = (await game(made, "POST", "/player-tokens", guest.secret, {})).body;
    expect(errorOf(await game(made, "GET", "/player", token))).toBe("bad_player_secret");
    const other = await whole("r-copy-other");
    expect(errorOf(await game(other, "GET", "/player", guest.secret))).toBe("bad_player_secret");
    await game(made, "DELETE", "/player", guest.secret);
    expect(errorOf(await game(made, "GET", "/player", guest.secret))).toBe("bad_player_secret");
  });
});

describe("a board for the last 24 hours", () => {
  it("is in the copy of a player with each hour, and goes with them", async () => {
    const made = await whole("r-window");
    const boards = [{ key: "hot", title: "Hot", mode: "best", period: "last_24_hours" }];
    expect((await send(made, "POST", "/boards", { boards })).status).toBe(200);
    for (const [player, score, ago] of [["p", 9, 5], ["p", 4, 0], ["q", 1, 0]] as const) expect((await sendEvent(made, player, { occurred_at: new Date(Date.now() - ago * 3_600_000).toISOString(), scores: [{ board: "hot", score }] })).status).toBe(200);
    const { body } = await send(made, "GET", "/players/p");
    expect(body.recent.map(({ board, score }: { board: string; score: number }) => [board, score])).toEqual([["hot", 9], ["hot", 4]]);
    expect(body.entries.filter(({ board }: { board: string }) => board === "hot")).toMatchObject([{ score: 9 }]);
    expect((await gone(made, "p")).body).toMatchObject({ deleted: true });
    expect(await inside(made, (store) => store.all("SELECT score FROM recent"))).toEqual([{ score: 1 }]);
  });
});

describe("a player whom the developer only keeps", () => {
  it("takes nothing new, whatever way it comes, and still copies and deletes", async () => {
    const made = await whole("r-kept");
    const { guest } = made;
    const before = (await send(made, "GET", "/players/p")).body;
    for (const player of ["p", guest.player]) expect((await send(made, "PUT", `/players/${player}/restricted`, { on: true })).body).toEqual({ restricted: true });
    const since = (await send(made, "GET", "/players/p")).body.restricted_since;
    await send(made, "PUT", "/players/p/restricted", { on: true });
    const at = new Date().toISOString();
    const no = "player_restricted";
    expect((await sendEvent(made, "p")).status).toBe(409);
    expect(errorOf(await sendEvent(made, "p"))).toBe(no);
    expect(errorOf(await send(made, "PUT", "/players/p", { look: { avatar: 1 }, occurred_at: at }))).toBe(no);
    expect(errorOf(await send(made, "POST", "/runs", { player: "p", board: "arcade" }))).toBe(no);
    expect(errorOf(await send(made, "POST", "/players/p/feedback", { kind: "idea", text: "More levels", occurred_at: at }, { "Idempotency-Key": "f" }))).toBe(no);
    expect(errorOf(await send(made, "PUT", "/players/p/saves/main", { base: 0, data: "x", occurred_at: at }))).toBe(no);
    expect(errorOf(await game(made, "POST", "/runs", guest.secret, { board: "arcade" }))).toBe(no);
    expect(errorOf(await game(made, "PUT", "/saves/main", guest.secret, { base: 0, data: "x" }))).toBe(no);
    expect((await send(made, "POST", "/import", { board: "arcade", entries: [{ player: "p", score: 5, occurred_at: at }] })).body).toMatchObject({ player_restricted: 1 });
    for (const [player, taken] of [["q", "p"], ["p", "q"]] as const) expect(errorOf(await send(made, "POST", `/players/${player}/merge`, { guest: taken, any: true }, { "Idempotency-Key": `m-${player}` }))).toBe(no);
    // Nothing about them moved, and the same call again kept the first day.
    expect((await send(made, "GET", "/players/p")).body).toEqual({ ...before, restricted_since: since });
    expect((await send(made, "PUT", "/players/p/restricted", { on: false })).body).toEqual({ restricted: false });
    expect((await sendEvent(made, "p")).status).toBe(200);
    await send(made, "PUT", "/players/p/restricted", { on: true });
    expect((await gone(made, "p")).body).toMatchObject({ deleted: true });
    // Another app has no such player.
    expect(errorOf(await send(await whole("r-kept-other"), "PUT", `/players/${guest.player}/restricted`, { on: true }))).toBe("no_player");
  });

  it("is in no player segment, comes back from a copy so, and outlives the quiet days for a while", async () => {
    const made = await whole("r-kept-copy");
    await send(made, "POST", "/setup", { segments: [{ key: "all", title: "All", when: ["counter.taps", ">", 0] }] });
    const members = async () => (await send(made, "GET", "/segments/all/players")).body.players.map(({ player }: { player: string }) => player);
    expect(await members()).toEqual(["p", "q"]);
    await send(made, "PUT", "/players/p/restricted", { on: true });
    expect(await members()).toEqual(["q"]);

    const lines = await inside(made, copyAll);
    const fresh = await newApp("r-kept-copied");
    await inside(fresh, (store) => restorePart(store, lines, Date.now()));
    expect((await send(fresh, "GET", "/players/p")).body.restricted_since).toBe((await send(made, "GET", "/players/p")).body.restricted_since);

    const there = (store: Store) => store.all("SELECT external_id AS id FROM player WHERE external_id IN ('p', 'q') ORDER BY 1").map(({ id }) => id);
    await inside(made, (store) => {
      store.all("UPDATE player SET last_day = '2020-01-01', created = 0 WHERE external_id IN ('p', 'q')");
      clean(store, Date.now(), null);
      expect(there(store)).toEqual(["p"]);
      clean(store, Date.now() + 732 * DAY, null);
      expect(there(store)).toEqual([]);
    });
  });
});

describe("segments: false with an event", () => {
  it("counts before the rules of the same event, creates the no with the player, and takes no yes", async () => {
    const made = await newApp("r-no");
    const said = await send(made, "POST", "/setup", {
      counters: [{ key: "taps", title: "Taps" }],
      currencies: [{ key: "coins", title: "Coins" }],
      segments: [{ key: "new", title: "New", when: ["counter.taps", "<", 100] }],
      rules: [{ key: "gift", title: "Gift", on: "go", when: ["segment.new", "=", 1], do: [{ points: "coins", amount: 5 }] }],
    });
    expect(said).toMatchObject({ status: 200 });
    const coins = async (player: string) => (await send(made, "GET", `/players/${player}/progress?utc_offset=0`)).body.currencies[0].balance;
    expect((await sendEvent(made, "said-no", { segments: false })).status).toBe(200);
    expect((await sendEvent(made, "said-nothing")).status).toBe(200);
    expect((await send(made, "GET", "/players/said-no")).body).toMatchObject({ no_segments: true });
    expect(await coins("said-nothing")).toBe(5);
    expect(await coins("said-no")).toBe(0);
    expect((await send(made, "GET", "/players/said-no")).body.events[0].event).not.toHaveProperty("segments");
    expect((await sendEvent(made, "said-no", { segments: true })).status).toBe(400);
    // An event that is refused writes nothing, so no no either.
    expect((await sendEvent(made, "late", { segments: false, occurred_at: new Date(Date.now() - 9 * DAY).toISOString() })).status).toBe(422);
    expect(errorOf(await send(made, "GET", "/players/late"))).toBe("no_player");
  });
});

describe("the message that a player was deleted", () => {
  it("goes out for each way that somebody chose it, with the cause, and only to who asked for it", async () => {
    const made = await whole("r-told");
    const hook = (events: string[]) => appObject(env, made.app).saveWebhook(webhook.parse({ url: `https://game.example/${events[0]}`, events }), LOTS);
    await hook(["goal.done"]);
    const bodies = () => inside(made, (store) => store.all<{ body: string }>("SELECT body FROM outbox WHERE kind = 'player.deleted' ORDER BY number").map(({ body }) => JSON.parse(body).data ?? JSON.parse(body)));
    await gone(made, "q");
    expect(await bodies()).toEqual([]);
    await hook(["player.deleted"]);
    await send(made, "PUT", "/players/p/studio", { on: true });
    await gone(made, "p");
    await gone(made, "p"); // Nobody is there any more.
    await game(made, "DELETE", "/player", made.guest.secret);
    await sendEvent(made, "quiet");
    const lines = await inside(made, (store) => {
      store.all("UPDATE player SET last_day = '2020-01-01', created = 0");
      store.all("UPDATE meta SET cleaned = NULL"); // The alarm that sends the messages may have cleaned up already.
      clean(store, Date.now(), null);
      return copyAll(store);
    });
    const told = await bodies();
    expect(told).toMatchObject([{ player: "p", cause: "developer", studio: true }, { player: made.guest.player, cause: "player" }, { player: "quiet", cause: "inactive" }]);
    expect(told.map((one) => "studio" in one)).toEqual([true, false, false]);
    // The news of a deletion survives a restore, although its player is gone.
    expect(lines.filter((line) => line.includes("player.deleted") && line.includes("quiet")).length).toBeGreaterThan(0);
  });

  it("is in our nightly copy only while it waits, and always in the developer's own file", async () => {
    const made = await whole("r-told-copy");
    await appObject(env, made.app).saveWebhook(webhook.parse({ url: "https://game.example/hook", events: ["player.deleted"] }), LOTS);
    await gone(made, "p");
    const inCopies = (state: string) =>
      inside(made, (store) => {
        store.all("UPDATE outbox SET state = ?", state);
        return [true, false].map((ours) => exportPart(store, "messages0", undefined, ours).lines.filter((line) => line.includes('"player.deleted"')).length);
      });
    expect([await inCopies("waiting"), await inCopies("sent"), await inCopies("failed")]).toEqual([[1, 1], [0, 1], [0, 1]]);
  });

  it("tells the game when the player also said yes to other games", async () => {
    const made = await whole("r-told-game");
    await send(made, "PUT", `/players/${made.guest.player}/studio`, { on: true });
    expect((await game(made, "DELETE", "/player", made.guest.secret)).body).toEqual({ deleted: true, studio: true });
  });
});

describe("how long things stay", () => {
  it("has the longest time as its default, and refuses a longer or a too short one", async () => {
    const made = await newApp("r-times");
    for (const [name, { least, most }] of Object.entries(TIMES)) {
      for (const days of [least - 1, most + 1, 1.5]) expect([name, days, (await send(made, "POST", "/setup", { [name]: days })).status]).toEqual([name, days, 400]);
      for (const days of [least, most]) expect([name, days, (await send(made, "POST", "/setup", { [name]: days })).status]).toEqual([name, days, 200]);
      expect((await inside(made, (store) => store.all(`SELECT ${name} AS n FROM meta`)))[0]).toEqual({ n: most });
    }
  });

  it("needs the right to manage for any change, and not for the number that stands", () => {
    expect(opensUp({ quiet_days: 30 }, {})).toBe(true);
    expect(opensUp({ quiet_days: 730 }, {})).toBe(false);
    expect(opensUp({ log_days: 7 }, { log_days: 2 })).toBe(true);
    expect(opensUp({ log_days: 2 }, { log_days: 2 })).toBe(false);
  });

  it("goes by the number of the app at the clean-up, to the day", async () => {
    const made = await whole("r-shorter");
    await send(made, "POST", "/setup", { quiet_days: 30, log_days: 1, ledger_days: 30, currencies: [{ key: "coins", title: "Coins" }] });
    for (const player of ["p", "q"]) await send(made, "POST", `/players/${player}/points`, { currency: "coins", amount: 5, reason: "gift" }, { "Idempotency-Key": `c-${player}` });
    const day = (days: number) => new Date(Date.now() - days * DAY).toISOString().slice(0, 10);
    await inside(made, (store) => {
      store.all("UPDATE player SET last_day = ?, created = 0 WHERE external_id = 'p'", day(29));
      store.all("UPDATE player SET last_day = ?, created = 0 WHERE external_id = 'q'", day(32));
      store.all("UPDATE event_log SET time = ?", Date.now() - 1.2 * DAY);
      store.all("UPDATE ledger SET at = ?", Date.now() - 32 * DAY);
      expect(store.all("SELECT 1 FROM ledger").length).toBe(2);
      clean(store, Date.now(), null);
      expect(store.all("SELECT external_id AS id FROM player WHERE external_id IN ('p', 'q')")).toEqual([{ id: "p" }]);
      expect([store.all("SELECT 1 FROM event_log").length, store.all("SELECT 1 FROM ledger").length]).toEqual([0, 0]);
      expect(store.all("SELECT amount FROM balance JOIN player ON number = player WHERE external_id = 'p'").length).toBe(1);
    });
  });

  it("shortens the messages that are there, and never makes one longer than its player read", async () => {
    const made = await whole("r-letters");
    await send(made, "POST", "/players/p/feedback", { kind: "idea", text: "More levels", occurred_at: new Date().toISOString() }, { "Idempotency-Key": "f" });
    const days = () => inside(made, (store) => store.all<{ n: number }>("SELECT (ends - sent) / 86400000 AS n FROM feedback")[0]!.n);
    expect(await days()).toBe(180);
    await send(made, "POST", "/setup", { feedback_days: 10 });
    expect(await days()).toBe(10);
    await send(made, "POST", "/setup", { feedback_days: 90 });
    expect(await days()).toBe(10);
    // Undoing "done" goes by the number of now.
    const [{ id }] = (await send(made, "GET", "/players/p/feedback")).body.feedback;
    await appObject(env, made.app).finishFeedback(id, true, LOTS);
    await appObject(env, made.app).finishFeedback(id, false, LOTS);
    expect(await days()).toBeLessThanOrEqual(90);
  });

  it("is in the setup and the copy only when it is shorter, and comes back from one", async () => {
    const made = await whole("r-line");
    const line = (lines: string[]) => lines.filter((one) => one.startsWith('{"times":'));
    expect(line(await inside(made, copyAll))).toEqual([]);
    await send(made, "POST", "/setup", { quiet_days: 100, log_days: 2 });
    const lines = await inside(made, copyAll);
    expect(line(lines)).toEqual(['{"times":{"quiet_days":100,"log_days":2}}']);
    const fresh = await newApp("r-line-copied");
    await inside(fresh, (store) => restorePart(store, lines, Date.now()));
    expect(await appObject(env, fresh.app).setup()).toMatchObject({ quiet_days: 100, log_days: 2 });
    expect(await appObject(env, fresh.app).setup()).not.toHaveProperty("ledger_days");
  });
});

describe("an app that is marked as made for children", () => {
  it("says how many messages and saves are left from before, until they are gone", async () => {
    const made = await whole("r-children");
    const at = new Date().toISOString();
    await send(made, "POST", "/players/p/feedback", { kind: "idea", text: "More levels", occurred_at: at }, { "Idempotency-Key": "f" });
    for (const slot of ["one", "two"]) expect((await send(made, "PUT", `/players/p/saves/${slot}`, { base: 0, data: "x", occurred_at: at })).status).toBe(200);
    expect((await send(made, "POST", "/setup", { feedback: false, saves: null, boards: [{ ...OPEN, archived: true }] })).status).toBe(200);
    const mark = async () => (await send(made, "PUT", "/profile", { type: "game", name: "Nest", for_children: true })).body;
    expect((await mark()).left).toEqual({ messages: 1, saves: 2, proofs: 0 });
    await gone(made, "p");
    expect(await mark()).not.toHaveProperty("left");
  });
});

describe("what is refused and what is written down", () => {
  const look = (key: string) => eventSchema.safeParse({ player: "p", occurred_at: "2026-12-24T10:00:00Z", actions: [{ name: "go" }], look: { [key]: "x" } }).success;
  it("refuses keys that name a person, and takes those of a game", () => {
    for (const key of ["surname", "mail", "mobile", "tel", "birthday", "dob", "gender", "religion", "address", "work_email", "home_phone", "pet_name", "email", "name"]) expect([key, look(key)]).toEqual([key, false]);
    for (const key of ["city", "school", "weight", "age", "sex", "avatar", "mailbox", "names"]) expect([key, look(key)]).toEqual([key, true]);
    expect(setup.safeParse({ quiet_days: 30 }).success).toBe(true);
  });

  it("writes no email address, no IP address and no key into the log line", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => void lines.push(String(line)));
    const secret = `sr_sk_${"a".repeat(43)}`;
    report({ event: "test_failed", message: `no room for kim@example.test\nat 192.0.2.44 and 2001:db8::7 with ${secret}`, detail: "kim@example.test" });
    await vi.waitFor(() => expect(lines.length).toBeGreaterThan(0));
    expect(lines[0]).toContain("[email]");
    for (const word of ["kim@", "192.0.2.44", "2001:db8::7", secret]) expect(lines.join("\n")).not.toContain(word);
  });
});
