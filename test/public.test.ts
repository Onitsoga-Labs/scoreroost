import { env, exports } from "cloudflare:workers";
import { createCipheriv, createHmac } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type Actor, type App, createApp } from "../worker/apps";
import { birdName } from "../worker/bird-name";
import { judge } from "../worker/guard";
import { PublicBoards } from "../worker/public";
import { addPublicKey, changePublicKey, publicKeysOf, revokePublicKey, sealPlayer } from "../worker/public-keys";
import { REASONS } from "../worker/reasons";
import { v1 } from "../worker/v1";
import { CALLS } from "../worker/wire";
import { publicReads } from "../worker/public";
import { madeStudio, secretFor } from "./agent";

const GAME = "https://game.example";
const actor = (workspace: string): Actor => ({ user: `owner of ${workspace}`, workspace, role: "owner" });
const ask = async (path: string, init: RequestInit = {}, base = "https://scoreroost.test") => {
  const res = await exports.default.fetch(`${base}/v1${path}`, init);
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, body: (text ? JSON.parse(text) : null) as any };
};
const bearer = (value: string) => ({ headers: { Authorization: `Bearer ${value}` } });
const send = (secret: string, method: string, path: string, body: object, headers = {}) => ask(path, { method, headers: { ...bearer(secret).headers, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const now = () => new Date().toISOString();

/** An app with a public board of 25 players, a private board, a secret key and a public key. */
async function newApp(workspace: string) {
  await madeStudio(workspace);
  const app = (await createApp(env.DB, actor(workspace), "Game"))!;
  const secret = await secretFor(actor(workspace), app);
  const boards = [
    { key: "open", title: "Open", mode: "best", public: true, buckets: true, segment: true },
    { key: "shut", title: "Shut", mode: "best", buckets: true },
  ];
  expect((await send(secret, "POST", "/boards", { boards })).body.saved).toBe(true);
  for (const board of ["open", "shut"]) {
    const entries = Array.from({ length: 25 }, (_, i) => ({ player: `private-${workspace}-${i}`, occurred_at: now(), score: 100 - i }));
    expect((await send(secret, "POST", "/import", { board, entries })).body.counted).toBe(25);
  }
  const { key } = (await addPublicKey(env.DB, actor(workspace), app, { name: "website", origins: [GAME, "http://localhost:5173"] })) as { key: string };
  return { app, secret, key, path: `/public/${key}/boards/open` };
}
type Made = Awaited<ReturnType<typeof newApp>>;
let mine: Made;
let theirs: Made;
beforeAll(async () => {
  mine = await newApp("mine");
  theirs = await newApp("theirs");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const tokenFor = async ({ secret }: Made, player: string, more = {}) => (await send(secret, "POST", "/player-tokens", { player, ...more })).body.token as string;

describe("public reads", () => {
  it("shows a public board to anybody with the key, with handles and without a player's id", async () => {
    const top = await ask(`${mine.path}/top?limit=10`);
    expect(top.status).toBe(200);
    expect(top.body).toMatchObject({ board: "open", of: 25, next: expect.any(String) });
    expect(top.body.list[0]).toEqual({ place: 1, handle: expect.any(String), label: birdName(top.body.list[0].handle), score: 100, tiebreak: 0, period: null, show: null, look: null });
    // The cursor is sealed: it holds our number of a player, which tells who joined first. The same question gives the same one, for the cache.
    expect(top.body.next).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect((await ask(`${mine.path}/top?limit=10`)).body.next).toBe(top.body.next);
    for (const wrong of ["91.0.10", `${top.body.next.slice(0, -2)}AA`, "x".repeat(300)]) expect(await ask(`${mine.path}/top?limit=20&from=${wrong}`)).toMatchObject({ status: 400, body: { error: "bad_request", issues: [{ field: "from" }] } });
    const next = await ask(`${mine.path}/top?limit=20&from=${top.body.next}`);
    expect(next.body.list.map(({ place }: { place: number }) => place)).toEqual(Array.from({ length: 15 }, (_, i) => 11 + i));
    // The cache holds lists of a few sizes. Pages of any other size are cut from them, and are the same list. Who is hidden stands on no page, and ends none.
    const hide = (from: string) => send(mine.secret, "PUT", "/players/private-mine-4/hidden", { from });
    expect((await hide("public")).status).toBe(200);
    const all = (await ask(`${mine.path}/top`)).body;
    for (const limit of [1, 3, 5, 24]) {
      const list: unknown[] = [];
      for (let from = ""; ; ) {
        const page = (await ask(`${mine.path}/top?limit=${limit}${from && `&from=${from}`}`)).body;
        expect(Object.keys(page)).toEqual(Object.keys(all));
        expect(page.list.length).toBeLessThanOrEqual(limit);
        list.push(...page.list);
        if (!(from = page.next ?? "")) break;
      }
      expect(list).toEqual(all.list);
    }
    expect(all.list.map(({ place }: { place: number }) => place)).toEqual([1, 2, 3, 4, ...Array.from({ length: 20 }, (_, i) => 6 + i)]);
    await hide("nobody");
    const view = await ask(`${mine.path}/view`);
    expect(view.body).toMatchObject({ of: 25, place: null, better: null });
    expect(view.body.list.length).toBe(19);
    expect(view.body).not.toHaveProperty("next");
    const buckets = await ask(`${mine.path}/buckets`);
    expect(buckets.body.buckets[0]).toEqual({ score: 100, count: 1 });
    for (const { text, headers } of [top, next, view, buckets]) {
      expect(text).not.toMatch(/private-|"player"/);
      expect(headers.get("Cache-Control")).toBe("public, max-age=10");
      expect(headers.get("Vary")).toBe("Origin");
      expect(headers.get("Set-Cookie")).toBe(null);
    }
  });

  it("says since when a score of the last 24 hours counts, also in a list from the cache, and to no other studio", async () => {
    const hot = { key: "hot", title: "Hot", mode: "best", period: "last_24_hours", public: true };
    expect((await send(mine.secret, "POST", "/boards", { boards: [hot] })).body.saved).toBe(true);
    expect((await send(mine.secret, "POST", "/import", { board: "hot", entries: [{ player: "private-hot", occurred_at: now(), score: 5 }] })).body.counted).toBe(1);
    const path = `/public/${mine.key}/boards/hot`;
    const first = await ask(`${path}/top`);
    expect(first.body).toMatchObject({ board: "hot", of: 1, list: [{ score: 5, period: null }] });
    const age = Date.now() - Date.parse(first.body.since);
    expect([age >= 24 * 3_600_000, age <= 25 * 3_600_000 + 60_000, first.body.since.endsWith(":00:00.000Z")]).toEqual([true, true, true]);
    expect((await ask(`${path}/top`)).body).toEqual(first.body);
    for (const what of ["top", "view"]) expect((await ask(`${path}/${what}`)).text).not.toMatch(/private-|"player"/);
    expect((await ask(`${mine.path}/top`)).body).not.toHaveProperty("since");
    expect(await ask(`/public/${theirs.key}/boards/hot/top`)).toMatchObject({ status: 404, body: { error: "unknown_board" } });
  });

  it("answers a private board like one that does not exist, whatever else is sent", async () => {
    const token = await tokenFor(mine, "private-mine-3");
    for (const what of ["top", "view", "buckets"]) {
      for (const init of [{}, ...(what === "view" ? [bearer(token)] : [bearer(mine.secret), bearer(token)])]) {
        const [shut, none] = [await ask(`/public/${mine.key}/boards/shut/${what}`, init), await ask(`/public/${mine.key}/boards/none/${what}`, init)];
        expect([shut.status, shut.body]).toEqual([404, { error: "unknown_board", message: REASONS.unknown_board, board: "shut" }]);
        expect(shut.text.replace("shut", "none")).toBe(none.text);
        expect([shut.headers.get("Cache-Control"), none.headers.get("Cache-Control")]).toEqual(["no-store", "no-store"]);
      }
    }
  });

  it("keeps secret keys and public keys apart", async () => {
    for (const init of [bearer(mine.key), {}]) expect((await ask("/boards/open/top", init)).body.error).toBe("bad_key");
    expect((await ask(`/public/${mine.secret}/boards/open/top`)).body.error).toBe("bad_public_key");
    expect(await ask(`${mine.path}/view`, bearer(mine.secret))).toMatchObject({ status: 401, body: { error: "bad_player_token" } });
    // Nothing below /v1/public reaches the gate of secret keys.
    for (const path of [`/public/${mine.key}/boards`, `/public/${mine.key}/players/private-mine-1`, "/public/boards", "/public"]) {
      const { status, text } = await ask(path, bearer(mine.secret));
      expect([401, 404], path).toContain(status);
      expect(text).not.toContain("private-");
    }
    expect((await send(mine.secret, "POST", `${mine.path}/top`, {})).status).toBe(404);
  });

  it("lets only the listed websites in, and callers that are not a website", async () => {
    const from = (Origin: string, init: RequestInit = {}) => ask(`${mine.path}/top`, { ...init, headers: { Origin } });
    for (const origin of [GAME, "http://localhost:5173"]) {
      const { status, headers } = await from(origin);
      expect([status, headers.get("Access-Control-Allow-Origin"), headers.get("Vary"), headers.get("Access-Control-Allow-Credentials")]).toEqual([200, origin, "Origin", null]);
    }
    for (const origin of ["https://evil.example", `${GAME}.evil.example`, `${GAME}/`, GAME.replace("https", "http"), "null", "http://localhost:5174"]) {
      const { status, headers, body } = await from(origin);
      expect([status, body.error, headers.get("Access-Control-Allow-Origin"), headers.get("Cache-Control")], origin).toEqual([403, "origin_not_allowed", null, "no-store"]);
    }
    expect((await ask(`${mine.path}/top`)).headers.get("Access-Control-Allow-Origin")).toBe(null);

    const asked = await ask(`${mine.path}/view`, { method: "OPTIONS", headers: { Origin: GAME, "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": "authorization" } });
    expect(asked.status).toBe(204);
    expect(Object.fromEntries(asked.headers)).toMatchObject({ "access-control-allow-origin": GAME, "access-control-allow-headers": "Authorization, Content-Type, Idempotency-Key, Game-Version", "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS", "access-control-max-age": "7200", vary: "Origin" });
    const strange = await ask(`${mine.path}/view`, { method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "PUT" } });
    expect([strange.status, strange.headers.get("Access-Control-Allow-Origin"), strange.headers.get("Access-Control-Allow-Methods")]).toEqual([403, null, null]);
    // A refusal that the page's code has to read.
    const refused = await ask(`${mine.path}/view`, { headers: { Origin: GAME, Authorization: "Bearer sr_pt_wrong" } });
    expect([refused.body.error, refused.headers.get("Access-Control-Allow-Origin")]).toEqual(["bad_player_token", GAME]);
  });

  it("checks the key, the app and https before any cached answer, 5 seconds after a change at the latest", async () => {
    const one = await newApp("states");
    let now = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now });
    const status = async () => {
      const { status, body, headers } = await ask(`${one.path}/top`);
      return [status, body.error, headers.get("Cache-Control")];
    };
    const good = [200, undefined, "public, max-age=10"];
    expect(await status()).toEqual(good);
    /** Changes a row, and lets the 5 seconds go by. */
    const set = async (query: string) => {
      await env.DB.prepare(query).bind(one.app.id).run();
      vi.setSystemTime((now += 5000));
    };
    for (const [app, code, error] of [["suspended", 403, "suspended"], ["restoring", 503, "closed_for_now"], ["deleting", 401, "bad_public_key"]] as const) {
      await set(`UPDATE app SET status = '${app}' WHERE id = ?`);
      expect(await status()).toEqual([code, error, "no-store"]);
    }
    await set("UPDATE app SET status = 'live' WHERE id = ?");
    await set("UPDATE workspace SET frozen = 1 WHERE id = (SELECT workspace FROM app WHERE id = ?)");
    expect(await status()).toEqual([403, "suspended", "no-store"]);
    await set("UPDATE workspace SET frozen = NULL WHERE id = (SELECT workspace FROM app WHERE id = ?)");
    expect(await status()).toEqual(good);
    expect((await ask(`${one.path}/top`, {}, "http://scoreroost.test")).body.error).toBe("https_required");
    expect(await revokePublicKey(env.DB, actor("states"), one.app, one.key)).toBe(true);
    const gone = [401, "bad_public_key", "no-store"];
    vi.setSystemTime(now + 3999);
    expect(await status()).toEqual(good);
    vi.setSystemTime(now + 4000);
    // Also for the reads after the one that asked.
    for (let i = 0; i < 3; i++) expect(await status()).toEqual(gone);
    for (const wrong of ["sr_pk_", `${mine.key}x`, mine.key.slice(0, -1), `sr_pk_${"A".repeat(32)}`]) expect((await ask(`/public/${wrong}/boards/open/top`)).status).toBe(401);
  });

  it("never answers from an older memory of a key than 5 seconds, also while others ask again", async () => {
    const one = await newApp("busy");
    const now = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now });
    const status = async () => (await ask(`${one.path}/top`)).body.error;
    expect(await status()).toBeUndefined();
    // The day of the app is full: the last read that is let through is one of these 5 seconds.
    await env.DB.prepare("UPDATE app SET limits_json = ? WHERE id = ?").bind(JSON.stringify({ requests: { n: 0, per: "day" } }), one.app.id).run();
    await judge(env.DB);
    vi.setSystemTime(now + 4000);
    for (let i = 0; i < 3; i++) expect(await status()).toBe("over_budget");
    await env.DB.prepare("UPDATE app SET limits_json = NULL WHERE id = ?").bind(one.app.id).run();
    await judge(env.DB);
    expect(await status()).toBeUndefined(); // It opens at once.
    // Nobody reads for an hour, and the key is stopped meanwhile. Many come back at the same moment.
    expect(await revokePublicKey(env.DB, actor("busy"), one.app, one.key)).toBe(true);
    vi.setSystemTime(now + 3_600_000);
    expect(await Promise.all(Array.from({ length: 5 }, status))).toEqual(Array(5).fill("bad_public_key"));
  });

  it("remembers a key for 5 seconds, for the reads that the cache answers and for nothing else", async () => {
    const one = await newApp("remembered");
    const token = bearer(await tokenFor(one, "private-remembered-0"));
    let now = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now });
    const prepare = vi.spyOn(env.DB, "prepare");
    /** How often the calls ask D1 about the key. */
    const asks = async (...calls: (() => Promise<{ status: number }>)[]) => {
      prepare.mockClear();
      for (const call of calls) expect((await call()).status).toBeLessThan(500);
      return prepare.mock.calls.filter(([query]) => query.includes("FROM public_key")).length;
    };
    const get = (path: string, init?: RequestInit) => () => ask(`/public/${one.key}/${path}`, init);
    const cached = ["boards/open/top", "boards/open/view", "boards/open/buckets", "boards/open/teams", "catalog", "config", "counters", "online"];
    expect(await asks(...cached.map((path) => get(path)))).toBe(1);
    vi.setSystemTime((now += 3999));
    expect(await asks(get("boards/open/top"))).toBe(0);
    vi.setSystemTime((now += 1));
    // Many at once: one asks, and the others go on with what is remembered.
    expect(await asks(async () => (await Promise.all(Array.from({ length: 10 }, get("boards/open/top"))))[9]!)).toBe(1);
    // A player, a write and a read that no cache answers.
    const others = [get("boards/open/view", token), get("progress", token), get("config/mine", token), get("platforms"), get("opens", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }), get("guests", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })];
    expect(await asks(...others)).toBe(others.length);

    // The websites of the key still count, one that was added works at once, and a stopped key opens nothing but such a read.
    const from = async (Origin: string) => (await ask(`${one.path}/top`, { headers: { Origin } })).body.error;
    expect(await from("https://new.example")).toBe("origin_not_allowed");
    expect(await changePublicKey(env.DB, actor("remembered"), one.app, { key: one.key, origins: [GAME, "https://new.example"] })).toBeTruthy();
    expect([await from("https://new.example"), await from("https://evil.example")]).toEqual([undefined, "origin_not_allowed"]);
    expect(await revokePublicKey(env.DB, actor("remembered"), one.app, one.key)).toBe(true);
    expect((await ask(`${one.path}/top`)).status).toBe(200);
    expect((await ask(`${one.path}/view`, token)).body.error).toBe("bad_public_key");
    vi.setSystemTime((now += 5000));
    expect((await ask(`${one.path}/top`)).body.error).toBe("bad_public_key");
  });

  it("never wakes an app that closed inside the 5 seconds", async () => {
    const one = await newApp("closing");
    expect((await ask(`${one.path}/top`)).status).toBe(200);
    for (const change of ["status = 'deleting'", "status = 'restoring'", "status = 'live', rewound_json = '{}'"]) {
      await env.DB.prepare(`UPDATE app SET ${change} WHERE id = ?`).bind(one.app.id).run();
      expect((await ask(`${one.path}/top`)).body.error, change).toBe("closed_for_now");
    }
  });

  it("gives the cached part an address of our own, and nothing of the caller's request", async () => {
    // The local runtime has no cache, so this looks at what would be the name of the entry.
    const seen: Request[] = [];
    const real = PublicBoards.prototype.fetch;
    vi.spyOn(PublicBoards.prototype, "fetch").mockImplementation(function (this: PublicBoards, request) {
      seen.push(request);
      return real.call(this, request);
    });
    const headers = { Origin: GAME, Authorization: `Bearer ${mine.secret}`, Cookie: "a=b", "X-Other": "1", "Cache-Control": "no-cache" };
    expect((await ask(`${mine.path}/top?segment=PT&limit=5`, { headers })).status).toBe(200);
    expect((await ask(`${mine.path}/top?limit=05&segment=PT&segment=ES`)).status).toBe(200);
    expect((await ask(`${theirs.path}/top?limit=5&segment=PT`)).status).toBe(200);
    for (const bad of ["colour=red", "player=private-mine-1", "key=x", "limit=101", "from=1"]) expect(await ask(`${mine.path}/top?${bad}`), bad).toMatchObject({ status: 400, body: { error: "bad_request" } });
    expect((await ask(`${mine.path}/view?limit=5`)).status).toBe(400);
    const address = (app: App) => `https://public.invalid/${app.id}/open/top?segment=PT&limit=10`; // The next larger size of the cache.
    expect(seen.map(({ url }) => url)).toEqual([address(mine.app), address(mine.app), address(theirs.app)]);
    for (const request of seen) expect([...request.headers].filter(([name]) => ["origin", "authorization", "cookie", "x-other", "cache-control"].includes(name))).toEqual([]);
  });
});

describe("player tokens", () => {
  const view = (token: string, made = mine) => ask(`${made.path}/view`, bearer(token));

  it("shows one player their own place, and never through the cache", async () => {
    const made = await send(mine.secret, "POST", "/player-tokens", { player: "private-mine-12" });
    expect(made.body).toEqual({ token: expect.stringMatching(/^sr_pt_[A-Za-z0-9_-]+$/), expires_at: expect.any(String) });
    expect(Math.abs(Date.parse(made.body.expires_at) - Date.now() - 3_600_000)).toBeLessThan(5000);
    expect(made.headers.get("Cache-Control")).toBe("no-store");
    const cached = vi.spyOn(PublicBoards.prototype, "fetch");
    const { status, headers, body, text } = await view(made.body.token);
    expect([status, headers.get("Cache-Control"), body.place, body.of]).toEqual([200, "no-store", 13, 25]);
    expect(body.list.filter((line: { me?: true }) => line.me)).toMatchObject([{ place: 13, me: true }]);
    expect(text).not.toMatch(/private-|"player"/);
    expect(cached).not.toHaveBeenCalled();
  });

  it("hides the player in the token, and makes another one each time", async () => {
    const [a, b] = [await tokenFor(mine, "private-mine-1"), await tokenFor(mine, "private-mine-1")];
    expect(a).not.toBe(b);
    expect(a.slice(6, 22)).not.toBe(b.slice(6, 22)); // The nonce.
    expect(Buffer.from(a.slice(6), "base64url").toString("latin1")).not.toContain("private-");
  });

  it("refuses a token that is changed, cut, foreign, old or sealed with another key", async () => {
    const token = await tokenFor(mine, "private-mine-1");
    expect((await view(token)).body.place).toBe(2);
    const bad: Record<string, string> = { cut: token.slice(0, -1), longer: `${token}A`, empty: "sr_pt_", none: "x", foreign: await tokenFor(theirs, "private-mine-1"), huge: `sr_pt_${"A".repeat(5000)}` };
    // Every letter counts, the spare bits of the last one too.
    for (let i = 6; i < token.length; i++) bad[`letter ${i}`] = token.slice(0, i) + (token[i] === "A" ? "B" : "A") + token.slice(i + 1);
    const cipher = createCipheriv("aes-256-gcm", createHmac("sha256", "another secret").update("player token 1").digest(), Buffer.alloc(12));
    bad.forged = `sr_pt_${Buffer.concat([Buffer.alloc(12), cipher.update(JSON.stringify([mine.app.id, "private-mine-1", Date.now() + 1e6]), "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64url")}`;
    for (const [name, value] of Object.entries(bad)) expect(await view(value), name).toMatchObject({ status: 401, body: { error: "bad_player_token" } });
    for (const Authorization of [token, `Basic ${token}`]) expect((await ask(`${mine.path}/view`, { headers: { Authorization } })).status).toBe(401);

    const { token: short } = sealPlayer(mine.app.id, "private-mine-1", 1);
    expect((await view(short)).status).toBe(200);
    const later = Date.now() + 61_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    expect((await view(short)).body.error).toBe("bad_player_token");
  });

  it("asks for a player id and a time that fit, with a secret key", async () => {
    for (const bad of [{}, { player: "ann@example.com" }, { player: "p", minutes: 0 }, { player: "p", minutes: 1441 }, { player: "p", app: theirs.app.id }]) expect((await send(mine.secret, "POST", "/player-tokens", bad)).status, JSON.stringify(bad)).toBe(400);
    expect((await send(mine.key, "POST", "/player-tokens", { player: "p" })).status).toBe(401);
    expect((await send(await tokenFor(mine, "p"), "POST", "/player-tokens", { player: "p" })).status).toBe(401);
  });

  it("ends with the deletion of the player, also when the same id comes back", async () => {
    const token = await tokenFor(theirs, "private-theirs-0");
    expect((await view(token, theirs)).body.place).toBe(1);
    expect((await ask(`/players/private-theirs-0?occurred_at=${now()}`, { method: "DELETE", ...bearer(theirs.secret) })).body).toEqual({ deleted: true, receipt: expect.any(String) });
    const progress = async (value: string) => (await ask(`/public/${theirs.key}/progress`, bearer(value))).status;
    const old = async () => {
      expect(await view(token, theirs)).toMatchObject({ status: 401, body: { error: "bad_player_token" } });
      expect(await progress(token)).toBe(401);
    };
    await old();
    // A token that is made after the deletion shows an empty place, and stays good when they come back.
    const next = await tokenFor(theirs, "private-theirs-0");
    const { status, body } = await view(next, theirs);
    expect([status, body.place, body.of, body.list.some((line: { me?: true }) => line.me)]).toEqual([200, null, 24, false]);
    await new Promise((done) => setTimeout(done, 5)); // An event from the moment of the deletion would stay out.
    expect((await send(theirs.secret, "POST", "/events", { player: "private-theirs-0", occurred_at: now(), scores: [{ board: "open", score: 200 }] }, { "Idempotency-Key": "back" })).body.scores[0].result).toBe("counted");
    await old();
    expect((await view(next, theirs)).body.place).toBe(1);
    expect(await progress(next)).toBe(200);
  });

  it("never writes the token or the player to the log", async () => {
    const token = await tokenFor(mine, "private-mine-1");
    const said: unknown[] = [];
    for (const level of ["log", "error", "warn", "info", "debug"] as const) vi.spyOn(console, level).mockImplementation((...line) => void said.push(line));
    await view(`${token}A`);
    await env.DB.exec("ALTER TABLE public_key RENAME TO away");
    const failed = await view(token);
    await env.DB.exec("ALTER TABLE away RENAME TO public_key");
    expect([failed.status, failed.body.error]).toEqual([500, "internal"]);
    const logged = JSON.stringify(said);
    expect(logged).toContain("/v1/public/:key/");
    for (const secret of [token.slice(6), "private-", mine.key]) expect(logged).not.toContain(secret);
  });
});

it("counts by app, and by app and player, and says when to come back", async () => {
  const counted: string[] = [];
  let full = "";
  for (const name of ["LIMIT_PUBLIC", "LIMIT_PLAYER", "LIMIT_PLAYERS", "LIMIT_VISITOR"] as const) {
    vi.spyOn(env[name], "limit").mockImplementation(async ({ key }) => {
      counted.push(`${name} ${key}`);
      return { success: name !== full };
    });
  }
  const id = mine.app.id;
  const token = await tokenFor(mine, "private-mine-1");
  const headers = { Authorization: `Bearer ${token}`, "CF-Connecting-IP": "192.0.2.7" };
  await ask(`${mine.path}/top`, { headers });
  await ask(`${mine.path}/view`, { headers });
  expect(counted).toEqual([`LIMIT_PUBLIC door ${id} 192.0.2.7`, `LIMIT_VISITOR ${id} 192.0.2.7`, `LIMIT_PUBLIC ${id} visitors`, `LIMIT_PLAYER ${id} private-mine-1`, `LIMIT_VISITOR mine ${id} 192.0.2.7`, `LIMIT_PLAYERS ${id}`]);
  const slow = async (what: string, init = {}) => {
    const { status, body, headers } = await ask(`${mine.path}/${what}`, init);
    return [status, body.error, headers.get("Retry-After"), headers.get("Cache-Control")];
  };
  const refused = [429, "slow_down", expect.stringMatching(/^([67]\d|8\d|90)$/), "no-store"];
  full = "LIMIT_PLAYER";
  counted.length = 0;
  expect(await slow("view", { headers })).toEqual(refused);
  expect(counted).toEqual([`LIMIT_PLAYER ${id} private-mine-1`]); // What the app has is not touched.
  expect((await ask(`${mine.path}/top`)).status).toBe(200);
  // The same for a visitor without a token: the public key stands in every page, so anybody can ask with it. One home counts as one.
  full = "LIMIT_VISITOR";
  counted.length = 0;
  const visitor = { headers: { "CF-Connecting-IP": "2001:db8:1:ab02:3:4:5:6" } };
  expect(await slow("top?limit=7", visitor)).toEqual(refused);
  expect(await slow("top?segment=PT", visitor)).toEqual(refused);
  expect((await exports.default.fetch(`https://scoreroost.test/embed/${mine.key}/open`, visitor)).status).toBe(429);
  expect(counted).toEqual(Array(3).fill([`LIMIT_PUBLIC door ${id} 2001:db8:1:ab`, `LIMIT_VISITOR ${id} 2001:db8:1:ab`]).flat());
  // Many guests of one address together have no more than it: a guest costs nothing.
  counted.length = 0;
  expect(await slow("view", { headers })).toEqual(refused);
  expect((await exports.default.fetch(`https://scoreroost.test/embed/${mine.key}/open`, { headers })).status).toBe(429);
  expect(counted).toEqual(Array(2).fill([`LIMIT_PLAYER ${id} private-mine-1`, `LIMIT_VISITOR mine ${id} 192.0.2.7`]).flat());
  full = "LIMIT_PLAYERS";
  expect(await slow("view", { headers })).toEqual(refused);
  // What visitors use up is not that of the players.
  full = "LIMIT_PUBLIC";
  expect((await ask(`${mine.path}/view`, { headers })).status).toBe(200);
  expect(await slow("top")).toEqual(refused);
});

it("keeps public keys to their own app, five live ones at most, with a line in the trail", async () => {
  const { app } = await newApp("keys");
  const who = actor("keys");
  const add = (name: string, origins: string[] = []) => addPublicKey(env.DB, who, app, { name, origins });
  const first = (await publicKeysOf(env.DB, app))[0]!;
  expect(first).toEqual({ key: expect.stringMatching(/^sr_pk_[A-Za-z0-9_-]{32}$/), name: "website", origins: [GAME, "http://localhost:5173"], created: expect.any(Number), revoked: null });
  expect(await add("website", first.origins)).toEqual(first); // The same call again.
  for (const name of ["b", "c", "d", "e"]) expect(await add(name)).toMatchObject({ name, origins: [] });
  expect(await add("f")).toBe("too_many_public_keys");
  expect(await changePublicKey(env.DB, who, app, { key: first.key, origins: [] })).toEqual({ ...first, origins: [] });
  // The key of another app.
  expect(await changePublicKey(env.DB, who, app, { key: mine.key, name: "taken" })).toBe(null);
  expect(await revokePublicKey(env.DB, who, app, mine.key)).toBe(false);
  expect((await ask(`${mine.path}/top`)).status).toBe(200);
  expect(await revokePublicKey(env.DB, who, app, first.key)).toBe(true);
  expect(await revokePublicKey(env.DB, who, app, first.key)).toBe(false);
  expect(await changePublicKey(env.DB, who, app, { key: first.key, name: "back" })).toBe(null);
  expect(await add("f")).toMatchObject({ name: "f" });
  const { results } = await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND what LIKE 'public_key%' ORDER BY id").bind(app.id).all<{ what: string }>();
  expect(results.map(({ what }) => what.slice(11))).toEqual(["add", "add", "add", "add", "add", "change", "revoke", "add"]);
});

it("has every call of /v1 in the one list of who may do what", () => {
  const real = [...v1.routes.map(({ method, path }) => `${method} /v1${path}`), ...publicReads.routes.map(({ method, path }) => `${method} /v1/public${path}`)];
  expect([...new Set(real.filter((call) => !call.startsWith("ALL ")))].sort()).toEqual(Object.keys(CALLS).sort());
});
