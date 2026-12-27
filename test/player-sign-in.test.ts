import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createHash } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { exportPart, restorePart } from "../worker/app-object/export";
import type { Store } from "../worker/app-object/store";
import { type App, createApp, createTestApp } from "../worker/apps";
import { studioLines } from "../worker/copies";
import { guide } from "../worker/guide";
import { forgetKeys } from "../worker/provider-token";
import { addPublicKey, endOfNonce, revokePublicKey } from "../worker/public-keys";
import { restoreRules } from "../worker/restore-rules";
import { signInIds } from "../worker/schemas";
import { saveSignInIds } from "../worker/sign-in-ids";
import { SITE, Person, countingLimit, madeStudio, secretFor, studioOf, worker } from "./agent";

/* Players who sign in with Google or Apple inside a game. The keys are made here, and the two addresses of the providers are answered here. */

type Provider = "google" | "apple";
const GOOGLE = "1234567890-abcdefghijklmnop.apps.googleusercontent.com";
const APPLE = "com.example.game";
const ISS = { google: "https://accounts.google.com", apple: "https://appleid.apple.com" };
const ADDRESS = { google: "https://www.googleapis.com/oauth2/v3/certs", apple: "https://appleid.apple.com/auth/keys" };
const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const DAY = 86_400_000;
const NO_IDS = { google: [], apple: [] };
const b64 = (value: string | ArrayBuffer | object) => (value instanceof ArrayBuffer ? Buffer.from(value) : Buffer.from(typeof value === "string" ? value : JSON.stringify(value))).toString("base64url");
const sha = (text: string, as: "hex" | "base64url" = "hex") => createHash("sha256").update(text).digest(as);

const { SAYS } = Object.values(import.meta.glob("../src/changes.tsx", { eager: true }))[0] as Record<string, any>; // A page, so not one for the types of the Worker.

let pairs: Record<Provider | "stranger", CryptoKeyPair>;
let asked: string[] = []; // Every address that the Worker fetched.
let served: Record<Provider, () => Promise<Response>>;
let logged: string[] = [];
const pair = () => crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"]) as Promise<CryptoKeyPair>;
const keysOf = async (provider: Provider, kid: string = provider) => {
  const { kty, n, e } = (await crypto.subtle.exportKey("jwk", pairs[provider].publicKey)) as JsonWebKey;
  return Response.json({ keys: [{ kty, n, e, kid, alg: "RS256", use: "sig" }] }, { headers: { "Cache-Control": "public, max-age=20000" } });
};

beforeAll(async () => {
  const [google, apple, stranger] = await Promise.all([pair(), pair(), pair()]);
  pairs = { google: google!, apple: apple!, stranger: stranger! };
});
beforeEach(() => {
  forgetKeys();
  [asked, logged] = [[], []];
  served = { google: () => keysOf("google"), apple: () => keysOf("apple") };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    asked.push(url);
    const provider = (["google", "apple"] as const).find((one) => ADDRESS[one] === url);
    if (!provider) throw new Error("No other address is asked.");
    return served[provider]();
  });
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...said) => void logged.push(said.map(String).join(" ")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

let n = 0;
type Game = { app: App; key: string; secret: string; ip: string; workspace: string };
const actorOf = (workspace: string) => ({ user: `owner of ${workspace}`, workspace, role: "owner" as const });
async function keysFor(app: App, workspace: string): Promise<Game> {
  const { key } = (await addPublicKey(env.DB, actorOf(workspace), app, { name: "game", origins: ["https://game.example"] })) as { key: string };
  const secret = await secretFor(actorOf(workspace), app);
  const game = { app, key, secret, ip: `10.9.${n >> 8}.${n++ & 255}`, workspace };
  const board = { key: "arcade", title: "Arcade", mode: "best", public: true, most: 10_000, run_code: true, least_seconds: 1, unchecked: true };
  expect((await server(game, "POST", "/v1/boards", { boards: [board, { key: "total", title: "Total", mode: "total" }] })).status).toBe(200);
  return game;
}
async function studio(ids: { google?: string[]; apple?: string[] } = {}) {
  const workspace = `sign-in-${++n}`;
  await madeStudio(workspace);
  await saveSignInIds(env.DB, actorOf(workspace), NO_IDS, { google: [GOOGLE], apple: [APPLE], ...ids });
  return workspace;
}
const live = async (workspace: string, name = `Game ${++n}`) => keysFor((await createApp(env.DB, actorOf(workspace), name)) as App, workspace);
const testOf = async ({ app, workspace }: Game) => keysFor((await createTestApp(env, actorOf(workspace), app)) as App, workspace);

const said = async (res: Response) => ({ status: res.status, body: (await res.json()) as any, headers: res.headers });
const pub = async ({ key, ip }: Game, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  said(await worker(`${SITE}/v1/public/${key}${path}`, { method, headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }));
const as = (secret: string, more: Record<string, string> = {}) => ({ Authorization: `Bearer ${secret}`, ...more });
let events = 0;
const server = async ({ secret }: Pick<Game, "secret">, method: string, path: string, body?: unknown) =>
  said(await worker(`${SITE}${path}`, { method, headers: { ...as(secret), "Content-Type": "application/json", "Idempotency-Key": `e${++events}` }, body: body === undefined ? undefined : JSON.stringify(body) }));

const nonceOf = async (game: Game, provider: Provider = "google") => (await pub(game, "POST", "/sign-in/start", { provider })).body.nonce as string;
type Changes = { claims?: object; head?: object; by?: keyof typeof pairs };
async function token(provider: Provider, nonce: string, sub = "person-1", { claims = {}, head = {}, by = provider }: Changes = {}) {
  const now = Math.floor(Date.now() / 1000);
  const top = b64({ alg: "RS256", kid: provider, ...head });
  const body = b64({ iss: ISS[provider], aud: provider === "google" ? GOOGLE : APPLE, sub, exp: now + 600, iat: now, nonce, email: "somebody@people.example", name: "Some Body", picture: "https://people.example/face", ...claims });
  return `${top}.${body}.${b64(await crypto.subtle.sign(RSA, pairs[by].privateKey, new TextEncoder().encode(`${top}.${body}`)))}`;
}
/** A whole sign-in from the game. */
async function enter(game: Game, { provider = "google", sub, guest, ...changes }: Changes & { provider?: Provider; sub?: string; guest?: string } = {}) {
  const nonce = await nonceOf(game, provider);
  return pub(game, "POST", "/sign-in", { provider, nonce, token: await token(provider, nonce, sub, changes), ...(guest && { guest }) });
}
const why = ({ status, body }: { status: number; body: any }) => [status, body.error];
const inside = <T>({ app }: Game, run: (store: Store) => T) => runInDurableObject(appObject(env, app), (object) => run(object.store));
const row = (game: Game, id: string) => inside(game, (store) => store.all<Record<string, any>>("SELECT * FROM player WHERE external_id = ?", id)[0]);
const players = (game: Game) => inside(game, (store) => store.all("SELECT 1 FROM player").length);

/** One finished round. The run is moved back in time, so that no test waits. */
async function round(game: Game, secret: string, score: number) {
  const { run } = (await pub(game, "POST", "/runs", { board: "arcade" }, as(secret))).body;
  await inside(game, (store) => store.change(store.now(), () => store.all("UPDATE run SET started = started - 5000")));
  return pub(game, "POST", "/events", { scores: [{ board: "arcade", score, run }] }, as(secret, { "Idempotency-Key": `r${++events}` }));
}
const best = async (game: Game, player: string) => (await server(game, "GET", `/v1/players/${player}`)).body.entries?.map(({ score }: { score: number }) => score);

describe("a stolen secret of a player who signed in", () => {
  it("stops, also when it stood in a code, and a new sign-in brings back the same player", async () => {
    const game = await live(await studio());
    const { body: first } = await enter(game);
    await round(game, first.secret, 50);
    const { code } = (await pub(game, "POST", "/move-code", {}, as(first.secret))).body;
    expect((await server(game, "POST", `/v1/players/${first.player}/end-secrets`, {})).body).toEqual({ ended: true });
    expect(why(await pub(game, "GET", "/player", undefined, as(first.secret)))).toEqual([401, "bad_player_secret"]);
    expect((await pub(game, "POST", "/moves", { code })).status).not.toBe(200);
    const { body: again } = await enter(game);
    expect(again.player).toBe(first.player);
    expect(await best(game, again.player)).toEqual([50]);
    expect((await pub(game, "GET", "/player", undefined, as(again.secret))).status).toBe(200);
    // The new one makes a code too, and the device that takes it gets a secret that works.
    const next = (await pub(game, "POST", "/move-code", {}, as(again.secret))).body.code;
    const moved = (await pub(game, "POST", "/moves", { code: next })).body;
    expect((await pub(game, "GET", "/player", undefined, as(moved.secret))).status).toBe(200);
  });

  it("brings no results of a guest along, and the new secret of that guest does", async () => {
    const game = await live(await studio());
    const guest = (await pub(game, "POST", "/players", {})).body;
    await round(game, guest.secret, 70);
    const recovery = (await server(game, "POST", `/v1/players/${guest.player}/move-code`, { kind: "recovery" })).body.code;
    await server(game, "POST", `/v1/players/${guest.player}/end-secrets`, {});
    const { body: thief } = await enter(game, { sub: "thief", guest: guest.secret });
    expect(await best(game, thief.player)).toEqual([]);
    const { secret } = (await pub(game, "POST", "/moves", { code: recovery })).body;
    const { body: owner } = await enter(game, { sub: "owner", guest: secret });
    expect(await best(game, owner.player)).toEqual([70]);
  });

  it("keeps the higher number of the copy and of now after a restore", async () => {
    const game = await live(await studio());
    const [a, b] = [(await pub(game, "POST", "/players", {})).body, (await pub(game, "POST", "/players", {})).body];
    const end = (player: string) => server(game, "POST", `/v1/players/${player}/end-secrets`, {});
    await end(a.player);
    const lines = await inside(game, (store) => {
      const all: string[] = [];
      for (let next: string | null = null; ; ) {
        const piece: { lines: string[]; next: string | null } = exportPart(store, next);
        all.push(...piece.lines);
        if ((next = piece.next) === null) return all;
      }
    });
    await end(b.player);
    const now = await inside(game, (store) => exportPart(store, null));
    const rules = restoreRules();
    now.lines.forEach((line) => rules.see(line));
    const loaded = [...lines.flatMap((line) => rules.load(line)), ...rules.left()].filter((line) => line.startsWith('{"player":')).map((line) => JSON.parse(line));
    for (const { player } of [a, b]) expect(loaded.find((one) => one.player === player)).toMatchObject({ secrets_ended: 1 });
  });
});

describe("a sign-in in a game", () => {
  it("gives a player and a secret for 90 days, and keeps nothing of the token", async () => {
    const game = await live(await studio());
    const { status, body } = await enter(game);
    expect(status).toBe(200);
    expect(body).toEqual({ player: expect.stringMatching(/^pl_[\w-]{32}$/), secret: expect.stringMatching(/^sr_ps_[\w-]+$/), expires_at: expect.any(String) });
    expect(Math.abs(Date.parse(body.expires_at) - Date.now() - 90 * DAY)).toBeLessThan(60_000);
    expect((await round(game, body.secret, 50)).body.scores[0].result).toBe("counted");
    // The secret opens what that of a guest opens, and no call of a server.
    const { token: pass } = (await pub(game, "POST", "/player-tokens", {}, as(body.secret))).body;
    expect((await pub(game, "GET", "/boards/arcade/view", undefined, as(pass))).body.place).toBe(1);
    expect(why(await server(body, "GET", `/v1/players/${body.player}`))).toEqual([401, "bad_key"]);

    const all = await inside(game, (store) => JSON.stringify(["player", "sign_in_nonce", "event_key", "event_log", "entry"].map((table) => store.all(`SELECT * FROM ${table}`))));
    // With whom they signed in is there on purpose, and nothing else of it.
    expect(all.match(/google/g)).toEqual(["google"]);
    expect(all).toContain('"provider":"google"');
    expect(all).not.toMatch(/person-1|people\.example|Some Body/);
    expect(await row(game, body.player)).toMatchObject({ guest: 0, device: 2 });
    expect((await server(game, "GET", `/v1/players/${body.player}`)).body).toMatchObject({ signed_in: true });
    expect((await server(game, "GET", `/v1/players/${body.player}`)).body).not.toHaveProperty("made_by_game");
    expect(asked).toEqual([ADDRESS.google]); // Once, without anything about the person.
  });

  it("takes both providers, and the nonce as it is or as its SHA-256", async () => {
    const game = await live(await studio());
    const ids = new Set<string>();
    for (const provider of ["google", "apple"] as const) {
      for (const form of [(nonce: string) => nonce, (nonce: string) => sha(nonce), (nonce: string) => sha(nonce, "base64url")]) {
        const nonce = await nonceOf(game, provider);
        const { status, body } = await pub(game, "POST", "/sign-in", { provider, nonce, token: await token(provider, nonce, "same", { claims: { nonce: form(nonce) } }) });
        expect(status).toBe(200);
        ids.add(body.player);
      }
    }
    expect(ids.size).toBe(2); // The same words at two providers are two people.
    const nonce = await nonceOf(game);
    expect((await pub(game, "POST", "/sign-in", { provider: "google", nonce, token: await token("google", nonce, "same", { claims: { iss: "accounts.google.com" } }) })).status).toBe(200);
  });

  it("refuses every token that is not whole, ours, or of now", async () => {
    const game = await live(await studio());
    const now = Math.floor(Date.now() / 1000);
    const wrong: [Changes, string][] = [
      [{ by: "stranger" }, "wrong_sign_in"],
      [{ head: { alg: "none" } }, "wrong_sign_in"],
      [{ head: { alg: "HS256" } }, "wrong_sign_in"],
      [{ head: { alg: "RS512" } }, "wrong_sign_in"],
      [{ head: { crit: ["exp"] } }, "wrong_sign_in"],
      [{ head: { kid: "nobody" } }, "wrong_sign_in"],
      [{ head: { kid: undefined, jwk: {} } }, "wrong_sign_in"],
      [{ claims: { iss: "https://accounts.google.com.evil.example" } }, "wrong_sign_in"],
      [{ claims: { iss: ISS.apple } }, "wrong_sign_in"],
      [{ claims: { aud: "999999999-zzzzzzzzzzzz.apps.googleusercontent.com" } }, "wrong_client_id"],
      [{ claims: { aud: [GOOGLE] } }, "wrong_sign_in"],
      [{ claims: { exp: now - 61 } }, "wrong_sign_in"],
      [{ claims: { exp: undefined } }, "wrong_sign_in"],
      [{ claims: { iat: now + 90 } }, "wrong_sign_in"],
      [{ claims: { sub: "" } }, "wrong_sign_in"],
      [{ claims: { nonce: "another" } }, "wrong_nonce"],
      [{ claims: { nonce: undefined } }, "wrong_nonce"],
    ];
    for (const [changes, error] of wrong) expect((await enter(game, changes)).body.error, JSON.stringify(changes)).toBe(error);
    // Clocks may differ by a minute.
    expect((await enter(game, { claims: { exp: now - 30, iat: now + 30 } })).status).toBe(200);

    const nonce = await nonceOf(game);
    const good = await token("google", nonce);
    const [head, body, signature] = good.split(".") as [string, string, string];
    for (const bad of [`${head}.${body}.`, `${head}.${body}`, "", `${good}.x`, "a".repeat(5000), "test:"]) expect((await pub(game, "POST", "/sign-in", { provider: "google", nonce, token: bad })).body.error, bad.slice(0, 20)).toBe("bad_request");
    for (const bad of [`${head}.${b64({ ...JSON.parse(Buffer.from(body, "base64url").toString()), sub: "person-2" })}.${signature}`, "a.b.c", `${b64("[]")}.${b64("null")}.x`]) {
      expect((await pub(game, "POST", "/sign-in", { provider: "google", nonce, token: bad })).body.error).toBe("wrong_sign_in");
    }
    expect((await pub(game, "POST", "/sign-in", { provider: "google", nonce, token: good, email: "x" })).body.error).toBe("bad_request");
    expect((await pub(game, "POST", "/sign-in", { provider: "google", nonce, token: good.padEnd(9000, "a") })).status).toBe(413);
    // None of these used the nonce up, and none made a player.
    expect(await players(game)).toBe(1);
    expect((await pub(game, "POST", "/sign-in", { provider: "google", nonce, token: good })).status).toBe(200);
  });

  it("takes a nonce once, for 10 minutes, for its app and its provider", async () => {
    const workspace = await studio();
    const [game, other] = [await live(workspace), await live(workspace)];
    const send = async (nonce: string, at = game, provider: Provider = "google") => why(await pub(at, "POST", "/sign-in", { provider, nonce, token: await token(provider, nonce) }));
    const nonce = await nonceOf(game);
    expect(await send(nonce, other)).toEqual([401, "wrong_nonce"]);
    expect(await send(nonce, game, "apple")).toEqual([401, "wrong_nonce"]);
    // Of all the ways to write its end, only its own opens it: another one would be a second use.
    const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"];
    const fits = letters.flatMap((a) => letters.map((b) => `${nonce.slice(0, -2)}${a}${b}`)).filter((text) => endOfNonce(game.app.id, "google", text) !== null);
    expect(fits).toEqual([nonce]);
    expect(await send(`${nonce[0] === "A" ? "B" : "A"}${nonce.slice(1)}`)).toEqual([401, "wrong_nonce"]);
    // Two at once: one gets in.
    const both = await Promise.all([send(nonce), send(nonce)]);
    expect(both.map(([status]) => status).sort()).toEqual([200, 401]);
    expect(await send(nonce)).toEqual([401, "wrong_nonce"]);

    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 400 * DAY });
    const old = await nonceOf(game);
    vi.setSystemTime(Date.now() + 10 * 60_000 + 1);
    expect(await send(old)).toEqual([401, "wrong_nonce"]);
  });

  it("takes a nonce once in a test app too, also after its clock moved a day ahead", async () => {
    const game = await testOf(await live(await studio()));
    const nonce = await nonceOf(game);
    const body = { provider: "google", nonce, token: await token("google", nonce) };
    expect((await pub(game, "POST", "/sign-in", body)).status).toBe(200);
    expect((await server(game, "POST", "/v1/clock", { forward_minutes: 24 * 60 })).status).toBe(200);
    expect(await inside(game, (store) => clean(store, store.now()))).toBe(false);
    expect(why(await pub(game, "POST", "/sign-in", body))).toEqual([401, "wrong_nonce"]);
  });

  it("knows a person in every game of a studio, and in no other studio", async () => {
    const [here, there] = [await studio(), await studio()];
    const [one, two, three] = [await live(here), await live(here), await live(there)];
    const [a, b, c] = [await enter(one), await enter(two), await enter(three)];
    expect(a.body.player).toBe(b.body.player);
    expect(c.body.player).not.toBe(a.body.player);
    // The same id, but the secret of one game opens no other.
    expect(why(await pub(two, "POST", "/player-tokens", {}, as(a.body.secret)))).toEqual([401, "bad_player_secret"]);
    // The ids of another studio.
    const far = await live(await studio({ google: ["55555555-aaaaaaaaaaaa.apps.googleusercontent.com"], apple: [] }));
    expect(why(await enter(far))).toEqual([401, "wrong_client_id"]);
    expect(why(await pub(far, "POST", "/sign-in/start", { provider: "apple" }))).toEqual([409, "sign_in_not_set_up"]);
  });

  it("is open to the game's server too, with the same answer", async () => {
    const game = await live(await studio());
    const nonce = await nonceOf(game);
    const body = { provider: "google", nonce, token: await token("google", nonce) };
    expect(why(await said(await worker(`${SITE}/v1/sign-in`, { method: "POST", body: JSON.stringify(body) })))).toEqual([401, "bad_key"]);
    const { body: got, status } = await server(game, "POST", "/v1/sign-in", body); // From no address of the device that started it.
    expect(status).toBe(200);
    expect((await enter(game)).body.player).toBe(got.player);
    expect((await round(game, got.secret, 5)).status).toBe(200);
    // Its own count: a flood of games does not reach it.
    vi.spyOn(env.LIMIT_PUBLIC, "limit").mockImplementation(async ({ key }) => ({ success: !key.endsWith(" sign-in") }));
    expect(why(await enter(game))).toEqual([429, "slow_down"]);
    const again = await nonceOf(game);
    expect((await server(game, "POST", "/v1/sign-in", { provider: "google", nonce: again, token: await token("google", again) })).status).toBe(200);
  });

  it("obeys the gates of a public key", async () => {
    const game = await live(await studio());
    const nonce = await nonceOf(game);
    const body = { provider: "google", nonce, token: await token("google", nonce) };
    expect(why(await pub(game, "POST", "/sign-in", body, { Origin: "https://evil.example" }))).toEqual([403, "origin_not_allowed"]);
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(game.app.id).run();
    expect(why(await pub(game, "POST", "/sign-in", body))).toEqual([403, "suspended"]);
    await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = ?").bind(game.app.id).run();
    const fine = await pub(game, "POST", "/sign-in", body, { Origin: "https://game.example" });
    expect([fine.status, fine.headers.get("Access-Control-Allow-Origin")]).toEqual([200, "https://game.example"]);
    await revokePublicKey(env.DB, actorOf(game.workspace), game.app, game.key);
    expect(why(await pub(game, "POST", "/sign-in/start", { provider: "google" }))).toEqual([401, "bad_public_key"]);
  });
});

describe("the keys of a provider", () => {
  it("are asked for once, again for a new name, and once a minute at most", async () => {
    const game = await live(await studio());
    for (let i = 0; i < 3; i++) expect((await enter(game)).status).toBe(200);
    expect(asked).toHaveLength(1);
    // The provider changed its key: one more fetch finds it.
    served.google = () => keysOf("google", "new");
    expect((await enter(game, { head: { kid: "new" } })).status).toBe(200);
    expect(asked).toHaveLength(2);
    for (let i = 0; i < 3; i++) expect((await enter(game, { head: { kid: `made-up-${i}` } })).body.error).toBe("wrong_sign_in");
    expect(asked).toHaveLength(2);
  });

  it("let good tokens of a new key in while it is on its way, and after it did not come once", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 400 * DAY });
    const game = await live(await studio());
    expect((await enter(game)).status).toBe(200);
    served.google = () => keysOf("google", "new");
    const four = await Promise.all(Array.from({ length: 4 }, () => enter(game, { head: { kid: "new" } })));
    expect(four.map(({ status }) => status)).toEqual([200, 200, 200, 200]);

    vi.setSystemTime(Date.now() + 61_000);
    served.google = async () => new Response("no", { status: 500 });
    expect(why(await enter(game, { head: { kid: "newer" } }))).toEqual([503, "sign_in_unavailable"]);
    served.google = () => keysOf("google", "newer");
    expect(why(await enter(game, { head: { kid: "newer" } }))).toEqual([503, "sign_in_unavailable"]);
    vi.setSystemTime(Date.now() + 10_001);
    expect((await enter(game, { head: { kid: "newer" } })).status).toBe(200);
  });

  it("work beside one that we cannot read", async () => {
    const game = await live(await studio());
    const { keys } = (await (await keysOf("google")).json()) as { keys: object[] };
    served.google = async () => Response.json({ keys: [{ kty: "RSA", n: "x", e: "AQAB" }, { kty: "RSA", kid: "a", n: "?", e: "AQAB" }, { kty: "RSA", kid: "b" }, { kty: "EC", kid: "c", crv: "P-256" }, { ...keys[0], kid: "k".repeat(201) }, null, ...keys] });
    expect((await enter(game)).status).toBe(200);
  });

  it("refuse clearly when the provider does not answer, and do not ask at once again", async () => {
    const game = await live(await studio());
    for (const [i, bad] of ([async () => new Response("no", { status: 500 }), async () => Response.json({ keys: "x" }), async () => Promise.reject(new Error("timed out"))] as (typeof served.google)[]).entries()) {
      forgetKeys();
      served.google = bad;
      const answer = await enter(game);
      expect(why(answer)).toEqual([503, "sign_in_unavailable"]);
      expect(answer.headers.get("Retry-After")).toBe("10");
      await enter(game);
      expect(asked).toHaveLength(i + 1);
    }
    // The other provider goes on.
    expect((await enter(game, { provider: "apple" })).status).toBe(200);
    expect(await players(game)).toBe(1);
  });

  it("count for one more hour after their time, while the provider does not answer", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const game = await live(await studio());
    expect((await enter(game)).status).toBe(200);
    served.google = async () => new Response("no", { status: 500 });
    vi.setSystemTime(Date.now() + 20_001_000); // The list was good for 20,000 seconds.
    expect((await enter(game)).status).toBe(200); // This one asked.
    expect((await enter(game)).status).toBe(200); // And this one did not, so soon after.
    expect(asked).toHaveLength(2);
    expect(why(await enter(game, { head: { kid: "unknown" } }))).toEqual([503, "sign_in_unavailable"]);
    expect(why(await enter(game, { by: "stranger" }))).toEqual([401, "wrong_sign_in"]);
    vi.setSystemTime(Date.now() + 3_600_000);
    expect(why(await enter(game))).toEqual([503, "sign_in_unavailable"]);
  });

  it("leave nothing of a person in a log or in the reports", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61_000 }); // The log has the same failure once a minute, and the test above had it.
    const game = await live(await studio());
    served.google = async () => new Response("no", { status: 500 });
    await enter(game, { sub: "secret-sub" });
    served.apple = async () => Response.json({ keys: [] });
    await enter(game, { provider: "apple", sub: "secret-sub" });
    forgetKeys();
    served.google = () => keysOf("google");
    const { body } = await enter(game, { sub: "secret-sub" });
    await enter(game, { sub: "secret-sub", by: "stranger" });
    await pub(game, "POST", "/sign-in", { provider: "google", nonce: await nonceOf(game), token: `${b64("{broken secret-sub")}.${b64("x")}.x` });
    expect(logged.length).toBeGreaterThan(0);
    const { results } = await env.DB.prepare("SELECT * FROM ops_error").all();
    expect(logged.join() + JSON.stringify(results)).not.toMatch(new RegExp(`secret-sub|people\\.example|Some Body|eyJ|sr_ps_|${body.player}`));
  });
});

describe("floods", () => {
  it("stop at the visitor before a token is looked at", async () => {
    const game = await live(await studio());
    const nonce = await nonceOf(game);
    const body = { provider: "google", nonce, token: await token("google", nonce) };
    const limit = countingLimit("LIMIT_OPEN", 1);
    expect((await pub(game, "POST", "/sign-in", { ...body, token: "a.b.c" })).body.error).toBe("wrong_sign_in");
    expect(why(await pub(game, "POST", "/sign-in", body))).toEqual([429, "slow_down"]);
    expect(asked).toEqual([]);
    expect(new Set(limit.mock.calls.map(([{ key }]) => key))).toEqual(new Set([`sign-in ${game.app.id} ${game.ip}`]));
  });

  it("of junk use up no count of the app, and one person has a count of their own", async () => {
    const game = await live(await studio());
    const [people, app] = [countingLimit("LIMIT_PLAYER", 2), countingLimit("LIMIT_PUBLIC", 3)];
    for (let i = 0; i < 5; i++) expect(why(await enter(game, { by: "stranger" }))).toEqual([401, "wrong_sign_in"]);
    expect([people.mock.calls.length, app.mock.calls.length]).toEqual([0, 0]);
    for (const status of [200, 200, 429, 429]) expect((await enter(game)).status).toBe(status);
    expect((await enter(game, { sub: "person-2" })).status).toBe(200);
    expect(app).toHaveBeenCalledTimes(3);
  });

  it("of one used token cost nothing of the day", async () => {
    const game = await live(await studio());
    const today = () => inside(game, (store) => store.all("SELECT events, open_calls, open_players FROM usage_day WHERE day = ?", new Date().toISOString().slice(0, 10))[0]);
    const before = (await today()) as { events: number };
    for (const send of [(body: object) => server(game, "POST", "/v1/sign-in", body), (body: object) => pub(game, "POST", "/sign-in", body)]) {
      const nonce = await nonceOf(game);
      const body = { provider: "google", nonce, token: await token("google", nonce) };
      expect((await send(body)).status).toBe(200);
      const used = await today();
      for (let i = 0; i < 10; i++) expect(why(await send(body))).toEqual([401, "wrong_nonce"]);
      expect(await today()).toEqual(used);
    }
    expect(await today()).toMatchObject({ events: before.events + 1, open_players: 0 });
  });

  it("of other calls leave a part of the day for people with a good token", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2028-03-03T23:30:00Z") }); // The whole share is open.
    const game = await live(await studio());
    const { secret } = (await enter(game)).body;
    const rows = game.app.room.strangers;
    const use = (calls: number, players: number) => inside(game, (store) => store.change(store.now(), () => store.all("UPDATE usage_day SET open_calls = ?, open_players = ?", Math.ceil((rows * calls) / 100), Math.ceil((rows * players) / 100 / 4))));
    await use(40, 10);
    expect(why(await pub(game, "POST", "/runs", { board: "arcade" }, as(secret)))).toEqual([429, "games_share_used"]);
    expect(why(await pub(game, "POST", "/players", {}))).toEqual([429, "no_new_players"]);
    expect((await enter(game)).status).toBe(200);
    expect((await enter(game, { sub: "new" })).status).toBe(200);
    // They have an end too, and the developer's server keeps the rest.
    await use(50, 20);
    expect(why(await enter(game))).toEqual([429, "games_share_used"]);
    expect(why(await enter(game, { sub: "newer" }))).toEqual([429, "no_new_players"]);
    const nonce = await nonceOf(game);
    expect((await server(game, "POST", "/v1/sign-in", { provider: "google", nonce, token: await token("google", nonce, "newer") })).status).toBe(200);
  });

  it("use the part of the day of new players, which a known player and the server do not need", async () => {
    const game = await live(await studio());
    expect((await enter(game)).status).toBe(200);
    const today = new Date().toISOString().slice(0, 10);
    expect(await inside(game, (store) => store.all("SELECT open_players, open_calls FROM usage_day WHERE day = ?", today)[0])).toEqual({ open_players: 1, open_calls: expect.any(Number) });
    await inside(game, (store) => store.change(store.now(), () => store.all("UPDATE usage_day SET open_players = 1000000")));
    expect(why(await enter(game, { sub: "new" }))).toEqual([429, "no_new_players"]);
    expect((await enter(game)).status).toBe(200);
    const nonce = await nonceOf(game);
    expect((await server(game, "POST", "/v1/sign-in", { provider: "google", nonce, token: await token("google", nonce, "new") })).status).toBe(200);
  });
});

describe("the secret of a signed-in player", () => {
  it("ends after 90 days, and a new device gets no more time", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 400 * DAY });
    const game = await live(await studio());
    const { player, secret, expires_at } = (await enter(game)).body;
    vi.setSystemTime(Date.now() + 80 * DAY);
    const { code } = (await pub(game, "POST", "/move-code", {}, as(secret))).body;
    const moved = (await pub(game, "POST", "/moves", { code })).body;
    expect(moved).toEqual({ player, secret: expect.any(String), expires_at });
    expect((await pub(game, "POST", "/player-tokens", {}, as(moved.secret))).status).toBe(200);
    vi.setSystemTime(Date.parse(expires_at) + 1);
    for (const one of [secret, moved.secret]) expect(why(await pub(game, "POST", "/player-tokens", {}, as(one)))).toEqual([401, "bad_player_secret"]);
    // Signing in again gives the same player.
    expect((await enter(game)).body.player).toBe(player);
  });

  it("does not come from a code that the developer's server made", async () => {
    const game = await live(await studio());
    const { player } = (await enter(game)).body;
    const { code } = (await server(game, "POST", `/v1/players/${player}/move-code`, {})).body;
    expect(why(await pub(game, "POST", "/moves", { code }))).toEqual([404, "wrong_move_code"]);
    expect((await server(game, "POST", "/v1/move-code", { code })).body).toEqual({ player });
  });

  it("dies with the player, who starts from nothing when they come back", async () => {
    const game = await live(await studio());
    const { player, secret } = (await enter(game)).body;
    await round(game, secret, 70);
    expect((await pub(game, "DELETE", "/player", undefined, as(secret))).body).toEqual({ deleted: true });
    expect(await row(game, player)).toBeUndefined();
    const [line] = (await env.DB.prepare("SELECT hash, at FROM deleted_player WHERE app = ?").bind(game.app.id).all<{ hash: string; at: number }>()).results;
    expect(line!.at).toBeGreaterThan(Date.now());

    await new Promise((done) => setTimeout(done, 5));
    const before = Date.now();
    const back = (await enter(game)).body;
    expect(back.player).toBe(player);
    expect(await best(game, player)).toEqual([]);
    expect(why(await pub(game, "POST", "/runs", { board: "arcade" }, as(secret)))).toEqual([401, "bad_player_secret"]);
    // New events count, and one from before the deletion stays away.
    expect((await round(game, back.secret, 30)).body.scores[0].result).toBe("counted");
    const event = (at: number) => server(game, "POST", "/v1/events", { player, occurred_at: new Date(at).toISOString(), scores: [{ board: "total", score: 1 }] });
    expect(why(await event(before - 60_000))).toEqual([422, "deleted"]);
    expect((await event(Date.now())).status).toBe(200);
    // The list in D1 agrees, so a restore would keep them.
    const now = await env.DB.prepare("SELECT at FROM deleted_player WHERE app = ?").bind(game.app.id).first<number>("at");
    const { created } = (await row(game, player))!;
    expect(now).toBeLessThan(created);

    // A second deletion counts again.
    expect((await server(game, "DELETE", `/v1/players/${player}?occurred_at=${new Date(Date.now() + 60_000).toISOString()}`)).body.deleted).toBe(true);
    expect(why(await pub(game, "POST", "/runs", { board: "arcade" }, as(back.secret)))).toEqual([401, "bad_player_secret"]);
    expect(await env.DB.prepare("SELECT at FROM deleted_player WHERE app = ?").bind(game.app.id).first<number>("at")).toBeGreaterThan(Date.now());
  });
});

describe("an id that starts with pl_", () => {
  it("is never made by the developer's server", async () => {
    const game = await live(await studio());
    expect((await server(game, "POST", "/v1/setup", { currencies: [{ key: "xp", title: "XP" }] })).status).toBe(200);
    const occurred_at = new Date().toISOString();
    const id = "pl_made-up";
    const scores = [{ board: "total", score: 1 }];
    expect(why(await server(game, "POST", "/v1/events", { player: id, occurred_at, scores }))).toEqual([409, "not_signed_in"]);
    expect(why(await server(game, "PUT", `/v1/players/${id}`, { look: { a: 1 }, occurred_at }))).toEqual([409, "not_signed_in"]);
    expect(why(await server(game, "POST", "/v1/runs", { player: id, board: "arcade" }))).toEqual([409, "not_signed_in"]);
    expect((await server(game, "POST", "/v1/import", { board: "total", entries: [{ player: id, score: 1, occurred_at }] })).body).toEqual({ counted: 0, kept: 0, deleted: 0, not_signed_in: 1 });
    expect((await server(game, "POST", "/v1/import/progress", { players: [{ player: id, occurred_at, points: [{ currency: "xp", balance: 5 }] }, { player: "somebody", occurred_at, points: [{ currency: "xp", balance: 5 }] }] })).body).toEqual({ counted: 1, kept: 0, deleted: 0, not_signed_in: 1, results: ["not_signed_in", "counted"] });
    await server(game, "POST", "/v1/events", { player: "g", guest: true, occurred_at, scores });
    expect(why(await server(game, "POST", `/v1/players/${id}/merge`, { guest: "g" }))).toEqual([409, "not_signed_in"]);
    expect(await players(game)).toBe(2); // The guest, and the one of the import.
    // For one who is here, the server sends as for anybody, and cannot make a guest of them.
    const { player } = (await enter(game)).body;
    expect((await server(game, "POST", "/v1/events", { player, guest: true, occurred_at: new Date().toISOString(), scores })).status).toBe(200);
    expect(await row(game, player)).toMatchObject({ guest: 0 });
  });

  it("comes back with its secret from our own copy", async () => {
    const game = await live(await studio());
    const { player, secret } = (await enter(game)).body;
    await round(game, secret, 12);
    const lines = await inside(game, (store) => exportPart(store, null).lines);
    expect(lines.filter((line) => line.includes('"signed_in":true'))).toHaveLength(1);
    await inside(game, (store) => store.change(store.now(), () => (store.all("DELETE FROM entry"), store.all("DELETE FROM player"))));
    await inside(game, (store) => restorePart(store, lines, store.now()));
    expect(await row(game, player)).toMatchObject({ device: 2 });
    expect((await pub(game, "POST", "/player-tokens", {}, as(secret))).status).toBe(200);
  });
});

describe("bringing a guest", () => {
  const guest = async (game: Game, score = 40) => {
    const made = (await pub(game, "POST", "/players", {})).body as { player: string; secret: string };
    if (score) expect((await round(game, made.secret, score)).body.scores[0].result).toBe("counted");
    return made;
  };

  it("moves them in once, and only while the account has nothing", async () => {
    const game = await live(await studio());
    const [first, second] = [await guest(game), await guest(game, 90)];
    const { player } = (await enter(game, { guest: first.secret })).body;
    expect(await best(game, player)).toEqual([40]);
    expect(await row(game, first.player)).toBeUndefined();
    expect(why(await pub(game, "POST", "/player-tokens", {}, as(first.secret)))).toEqual([401, "bad_player_secret"]);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM deleted_player WHERE app = ?").bind(game.app.id).first("n")).toBe(1);
    // A second one stays as they are, and the answer is the same.
    const again = await enter(game, { guest: second.secret });
    expect(Object.keys(again.body)).toEqual(["player", "secret", "expires_at"]);
    expect(await best(game, player)).toEqual([40]);
    expect(await best(game, second.player)).toEqual([90]);
  });

  it("says nothing about a guest who is hidden, empty or gone", async () => {
    const game = await live(await studio());
    const [hidden, empty, gone] = [await guest(game), await guest(game, 0), await guest(game)];
    await server(game, "PUT", `/v1/players/${hidden.player}/hidden`, { from: "public" });
    await pub(game, "DELETE", "/player", undefined, as(gone.secret));
    for (const one of [hidden, empty, gone]) {
      const answer = await enter(game, { guest: one.secret });
      expect([answer.status, Object.keys(answer.body)]).toEqual([200, ["player", "secret", "expires_at"]]);
      expect(await best(game, answer.body.player)).toEqual([]);
    }
    expect(await best(game, hidden.player)).toEqual([40]);
  });

  it("moves in a guest who never sent a score and has points, and no guest into an account that has points", async () => {
    const game = await live(await studio());
    expect((await server(game, "POST", "/v1/setup", { currencies: [{ key: "gold", title: "Gold" }] })).status).toBe(200);
    const pay = async (player: string) => expect((await server(game, "POST", `/v1/players/${player}/points`, { currency: "gold", amount: 5, reason: "gift" })).status).toBe(200);
    const gold = (player: string) => inside(game, (store) => store.all("SELECT amount FROM balance JOIN player ON number = player WHERE external_id = ?", player).map(({ amount }) => amount));
    const [first, second] = [await guest(game, 0), await guest(game)];
    await pay(first.player);
    const { player } = (await enter(game, { guest: first.secret })).body;
    expect([await gold(player), await row(game, first.player)]).toEqual([[5], undefined]);
    await enter(game, { guest: second.secret });
    expect([await best(game, player), await best(game, second.player)]).toEqual([[], [40]]);
  });

  it("puts the guest on the list in D1 with the next sign-in, when that failed", async () => {
    const game = await live(await studio());
    const guest = (await pub(game, "POST", "/players", {})).body;
    await round(game, guest.secret, 40);
    const listed = async () => (await env.DB.prepare("SELECT count(*) AS n FROM deleted_player WHERE app = ? AND hash = ?").bind(game.app.id, await appObject(env, game.app).hashOf(guest.player)).first<{ n: number }>())!.n;
    await env.DB.exec("CREATE TRIGGER no_list BEFORE INSERT ON deleted_player BEGIN SELECT RAISE(ABORT, 'down'); END");
    try {
      expect((await enter(game, { guest: guest.secret })).status).toBe(500);
    } finally {
      await env.DB.exec("DROP TRIGGER no_list");
    }
    expect(await listed()).toBe(0);
    const again = await enter(game, { guest: guest.secret });
    expect([again.status, await listed(), await best(game, again.body.player)]).toEqual([200, 1, [40]]);
  });

  it("refuses the secret of another app before the nonce is used", async () => {
    const workspace = await studio();
    const [game, other] = [await live(workspace), await live(workspace)];
    const { secret } = await guest(other);
    const nonce = await nonceOf(game);
    const body = { provider: "google", nonce, token: await token("google", nonce) };
    expect(why(await pub(game, "POST", "/sign-in", { ...body, guest: secret }))).toEqual([401, "bad_player_secret"]);
    expect((await pub(game, "POST", "/sign-in", body)).status).toBe(200);
  });

  it("gives one guest to one of two accounts that ask at once", async () => {
    const game = await live(await studio());
    const { secret } = await guest(game);
    const both = await Promise.all([enter(game, { sub: "a", guest: secret }), enter(game, { sub: "b", guest: secret })]);
    const scores = await Promise.all(both.map(({ body }) => best(game, body.player)));
    expect(scores.flat()).toEqual([40]);
  });

  it("takes a guest who is older than the deletion of the account", async () => {
    const game = await live(await studio());
    const old = await guest(game);
    const { secret } = (await enter(game)).body;
    await pub(game, "DELETE", "/player", undefined, as(secret));
    await new Promise((done) => setTimeout(done, 5));
    const { player } = (await enter(game, { guest: old.secret })).body;
    expect(await best(game, player)).toEqual([40]);
  });
});

describe("a test app", () => {
  it("takes a made-up token, and a live app never does", async () => {
    const game = await live(await studio({ google: [], apple: [] }));
    const testing = await testOf(game);
    const nonce = await nonceOf(testing, "apple");
    const one = await pub(testing, "POST", "/sign-in", { provider: "apple", nonce, token: "test:ann" });
    expect(one.status).toBe(200);
    expect((await round(testing, one.body.secret, 3)).status).toBe(200);
    // A real token needs the ids, also here.
    expect(why(await enter(testing))).toEqual([409, "sign_in_not_set_up"]);

    await saveSignInIds(env.DB, actorOf(game.workspace), NO_IDS, { google: [GOOGLE], apple: [APPLE] });
    const forLive = await nonceOf(game);
    expect(why(await pub(game, "POST", "/sign-in", { provider: "google", nonce: forLive, token: "test:ann" }))).toEqual([401, "wrong_sign_in"]);
    // Nobody has the same id in both, and no name gives the id of a person.
    const [real, tried] = [(await enter(game, { sub: "ann" })).body.player, (await enter(testing, { sub: "ann" })).body.player];
    const named = (await pub(testing, "POST", "/sign-in", { provider: "google", nonce: await nonceOf(testing), token: "test:ann" })).body.player;
    expect(new Set([real, tried, named, one.body.player]).size).toBe(4);
  });
});

describe("the code of the guide", () => {
  it("signs a player in as it stands, brings the guest, and goes on without a secret that has ended", async () => {
    const game = await testOf(await live(await studio()));
    const [sample] = [...guide("sign_in", SITE).matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code!);
    const made = (await pub(game, "POST", "/players", {})).body;
    await round(game, made.secret, 77);
    const run = new Function("fetch", "guest", `${sample!.replace("PUBLIC_KEY", game.key)}\nstate = guest; return { newNonce, enter, now: () => state };`);
    const go = run((url: string, init: RequestInit) => worker(url, { ...init, headers: { ...init.headers, "CF-Connecting-IP": game.ip } }), made);
    const first = await go.enter("google", await go.newNonce("google"), "test:ann");
    // The guest's own secret stays, or nobody could delete a guest who did not move.
    expect(go.now()).toEqual({ player: first.player, secret: first.secret, guest: made.secret });
    const again = await go.enter("google", await go.newNonce("google"), "test:ann");
    expect(go.now()).toEqual({ player: first.player, secret: again.secret, guest: made.secret });
    expect(await best(game, first.player)).toEqual([77]);
    await pub(game, "DELETE", "/player", undefined, as(first.secret));
    const other = run((url: string, init: RequestInit) => worker(url, init), { secret: "sr_ps_ended" });
    expect((await other.enter("apple", await other.newNonce("apple"), "test:ann")).player).toMatch(/^pl_/);
  });
});

describe("the two samples in one script", () => {
  const js = (topic: "sign_in" | "no_server") => [...guide(topic, SITE).matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code!);
  const [signs, onEnded, onJoin, onLeave] = js("sign_in") as [string, string, string, string];
  const scores = js("no_server")[1]!;
  const swap = (code: string, old: string | RegExp, by: string) => {
    expect(code.split(old)).toHaveLength(2);
    return code.replace(old, () => by);
  };
  const enters = swap(swap(swap(signs, /^const API.*\n/m, ""), /^let state.*\n/m, ""), "// Save it here.", "\nawait keep(state);");
  /** As the page says to change it. */
  const changed = swap(swap(swap(scores, /^ *if \(said\.error === "bad_player_secret"\) await keep\(\{\}\);\n/m, onEnded), /^ *if \(!state\.secret\) \{\n/m, onJoin), /^\/\/ For your button "Remove my scores"[\s\S]*?^\}\n/m, onLeave);

  async function start(game: Game, kept: object, code = changed) {
    const disk = { kept: structuredClone(kept) as any };
    const net = { down: false };
    const fetch = (url: string, init: RequestInit) =>
      net.down ? Promise.reject(new TypeError("offline")) : worker(url.replace("PUBLIC_KEY", game.key), { ...init, headers: { ...init.headers, "CF-Connecting-IP": game.ip } });
    const save = async (value: unknown) => void (disk.kept = JSON.parse(JSON.stringify(value)));
    const run = new Function("load", "save", "fetch", `return (async () => {\n${code}\n${enters}\nreturn { join, startRound, finishRound, leave, enter, newNonce };\n})();`);
    return { disk, net, ...(await run(async () => structuredClone(disk.kept), save, fetch)) };
  }
  const later = (game: Game) => inside(game, (store) => store.change(store.now(), () => store.all("UPDATE run SET started = started - 5000")));
  /** A player `test:ann` whose account had a score already, so the guest of this device stayed beside it. */
  async function both() {
    const game = await testOf(await live(await studio()));
    const other = await start(game, {});
    const account = await other.enter("google", await other.newNonce("google"), "test:ann");
    await round(game, account.secret, 50);
    const mine = await start(game, {});
    await mine.join();
    const guest = mine.disk.kept;
    await round(game, guest.secret, 70);
    await mine.enter("google", await mine.newNonce("google"), "test:ann");
    expect(mine.disk.kept).toEqual({ player: account.player, secret: expect.any(String), guest: guest.secret });
    return { game, mine, guest, player: account.player as string };
  }

  it("keep the guest's secret, the account and a waiting score when the account's secret ends", async () => {
    const { game, mine, guest, player } = await both();
    await mine.startRound();
    await later(game);
    mine.net.down = true;
    await mine.finishRound(90);
    const { waiting } = mine.disk.kept;
    expect(waiting).toMatchObject({ score: 90 });
    const ended = { ...mine.disk.kept, secret: "sr_ps_ended" };

    // As it was: all of it is lost, and the game says that no player is left.
    const before = await start(game, ended, scores);
    expect([before.disk.kept, await before.leave()]).toEqual([{}, true]);
    expect([await best(game, guest.player), await best(game, player)]).toEqual([[70], [50]]);

    const after = await start(game, ended);
    expect(after.disk.kept).toEqual({ player, guest: guest.secret, waiting });
    // No new guest takes the place of the account.
    expect([await after.join(), after.disk.kept]).toEqual([false, { player, guest: guest.secret, waiting }]);
    await after.enter("google", await after.newNonce("google"), "test:ann");
    await after.startRound();
    expect(after.disk.kept).toEqual({ player, secret: expect.any(String), guest: guest.secret });
    expect(await best(game, player)).toEqual([90]);
    expect([await after.leave(), after.disk.kept]).toEqual([true, {}]);
    expect([await best(game, guest.player), await best(game, player)]).toEqual([undefined, undefined]);
  });

  it("remove the guest and say that the account is left, when its secret has ended", async () => {
    const { game, mine, guest, player } = await both();
    const after = await start(game, { ...mine.disk.kept, secret: "sr_ps_ended" });
    after.net.down = true;
    expect([await after.leave(), after.disk.kept.guest]).toEqual([false, guest.secret]);
    after.net.down = false;
    expect([await after.leave(), after.disk.kept]).toEqual([false, { player }]);
    expect([await best(game, guest.player), await best(game, player)]).toEqual([undefined, [50]]);
  });

  it("answer false after a deletion on another device, until the player signs in once more", async () => {
    const { game, mine, player } = await both();
    expect(await (await start(game, mine.disk.kept)).leave()).toBe(true);
    expect([await mine.leave(), await mine.leave(), await mine.join(), mine.disk.kept]).toEqual([false, false, false, { player }]);
    await mine.enter("google", await mine.newNonce("google"), "test:ann");
    expect([await best(game, player), await mine.leave(), mine.disk.kept]).toEqual([[], true, {}]);
  });

  it("do not count a score that waits for another person who signs in", async () => {
    const { game, mine, player } = await both();
    await mine.startRound();
    await later(game);
    mine.net.down = true;
    await mine.finishRound(90);
    const after = await start(game, { ...mine.disk.kept, secret: "sr_ps_ended" });
    const bob = await after.enter("google", await after.newNonce("google"), "test:bob");
    expect(after.disk.kept).toMatchObject({ player: bob.player, waiting: { score: 90 } });
    await after.startRound();
    expect(after.disk.kept.waiting).toBeUndefined();
    expect([await best(game, player), await best(game, bob.player)]).toEqual([[50], []]);
  });

  it("still let a plain guest start again and leave", async () => {
    const game = await testOf(await live(await studio()));
    const guest = await start(game, { player: "open-gone", secret: "sr_ps_ended" });
    await guest.startRound();
    expect(guest.disk.kept).toEqual({});
    expect([await guest.join(), await guest.leave(), guest.disk.kept]).toEqual([true, true, {}]);
  });
});

describe("the ids of a studio", () => {
  it("have the form of an id, and are 10 of each at most", () => {
    const fits = (ids: object) => signInIds.safeParse({ google: [], apple: [], ...ids }).success;
    expect(fits({ google: [GOOGLE], apple: [APPLE, "com.example.web-login"] })).toBe(true);
    for (const google of ["GOCSPX-abcdefghijk", APPLE, `https://${GOOGLE}`, ` ${GOOGLE}`, `${GOOGLE}.evil.example`, "me@example.com"]) expect(fits({ google: [google] }), google).toBe(false);
    for (const apple of ["game", GOOGLE, "com..game", "me@example.com", "https://example.com", "com.example.game/x", `a.${"b".repeat(160)}`]) expect(fits({ apple: [apple] }), apple).toBe(false);
    expect(fits({ apple: Array.from({ length: 11 }, (_, i) => `com.example.g${i}`) })).toBe(false);
    expect(fits({ apple: [APPLE, APPLE] })).toBe(false);
  });

  it("are changed by an owner or an admin only, and stand in the log and in the download", async () => {
    const [ann, bob] = [new Person("ann-of-ids@scoreroost.test"), new Person("bob-of-ids@scoreroost.test")];
    vi.mocked(globalThis.fetch).mockRestore();
    for (const one of [ann, bob]) await one.signIn();
    const userOf = (who: Person) => env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(who.email).first<string>("id");
    const { workspace } = await studioOf(env.DB, (await userOf(ann))!);
    const at = `/api/studios/${workspace}/sign-in`;
    const ids = { google: [GOOGLE], apple: [APPLE] };
    const send = async (who: Person, method: string, body?: object) => {
      const res = await who.open(at, { method, headers: { Origin: SITE, "Content-Type": "application/json", "Sec-Fetch-Mode": "cors" }, body: body && JSON.stringify(body) });
      return [res.status, await res.json()] as [number, any];
    };
    expect(await send(ann, "GET")).toEqual([200, { google: [], apple: [], play_games: [], steam: [] }]);
    expect(await send(ann, "PUT", { ...ids, was: NO_IDS })).toEqual([200, ids]);
    expect(await send(ann, "PUT", { ...ids, was: NO_IDS })).toEqual([200, ids]); // The same press twice.
    expect((await send(ann, "PUT", { ...ids, was: ids, google: ["GOCSPX-secret"] }))[0]).toBe(400);
    expect(await send(ann, "GET")).toEqual([200, { ...ids, play_games: [], steam: [] }]);
    // A stranger, then each role.
    for (const method of ["GET", "PUT"]) expect((await send(bob, method, method === "PUT" ? { ...ids, was: ids } : undefined))[0]).toBe(404);
    for (const [role, status] of [["viewer", 403], ["member", 403], ["admin", 200]] as const) {
      await env.DB.prepare("INSERT INTO member VALUES (?, ?, ?, 0) ON CONFLICT DO UPDATE SET role = excluded.role").bind(workspace, await userOf(bob), role).run();
      expect((await send(bob, "GET"))[0], role).toBe(status);
      expect((await send(bob, "PUT", { ...ids, was: ids }))[0], role).toBe(status);
    }
    const { value } = await studioLines(env, { id: workspace, name: "x" }).next();
    expect(JSON.parse((value as string[])[0]!).studio.sign_in).toEqual({ ...ids, play_games: [], steam: [] });

    // Two people had the same page open. The second one hears it, and nothing of the first is lost.
    const more = { google: [GOOGLE], apple: [APPLE, "com.example.web"] };
    expect(await send(ann, "PUT", { ...more, was: ids })).toEqual([200, more]);
    expect(await send(bob, "PUT", { google: [], apple: [APPLE], was: ids })).toEqual([409, expect.objectContaining({ error: "sign_in_ids_changed" })]);
    expect(await send(ann, "GET")).toEqual([200, { ...more, play_games: [], steam: [] }]);
    // While the studio closes, an id can go and none can come.
    await env.DB.prepare("UPDATE workspace SET state = 'closing' WHERE id = ?").bind(workspace).run();
    expect(await send(ann, "PUT", { google: ["55555555-aaaaaaaaaaaa.apps.googleusercontent.com"], apple: [], was: more })).toEqual([403, expect.objectContaining({ error: "studio_closing" })]);
    expect(await send(ann, "PUT", { ...NO_IDS, was: more })).toEqual([200, NO_IDS]);

    // Each line says which id, and one that changed nothing is not there.
    const { results } = await env.DB.prepare("SELECT what FROM trail WHERE workspace = ? AND what LIKE 'studio.sign_in%' ORDER BY time, rowid").bind(workspace).all<{ what: string }>();
    expect(results.map(({ what }) => what)).toEqual([`studio.sign_in +google:${GOOGLE} +apple:${APPLE}`, "studio.sign_in +apple:com.example.web", `studio.sign_in -google:${GOOGLE} -apple:${APPLE} -apple:com.example.web`]);
    expect(SAYS["studio.sign_in"]!(results[1]!.what.slice(15))).toBe("Changed the ids for sign-in inside games: added com.example.web.");
  });
});
