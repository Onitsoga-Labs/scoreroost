import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type App, createApp, createTestApp } from "../worker/apps";
import { studioLines } from "../worker/copies";
import { deleteStudio } from "../worker/deletion";
import { forgetKeys } from "../worker/provider-token";
import { addPublicKey, openPlaySecret, openSteamKey } from "../worker/public-keys";
import { dropSteamKey, savePlayClient, saveSignInIds, saveSteamKey, waysOf } from "../worker/sign-in-ids";
import { forgetRefusals } from "../worker/steam";
import { Person, SITE, api, countingLimit, madeStudio, secretFor, worker } from "./agent";

/* Game Center, Play Games and Steam. Apple's certificate is made here, and the addresses of Apple, Google and Steam are answered here. */

const BUNDLE = "com.example.game";
const CLIENT = "1234567890-abcdefghijklmnop.apps.googleusercontent.com";
const SECRET = "made-up-secret-of-a-test"; // Not one of Google.
const KEY_URL = "https://static.gc.apple.com/public-key/gc-prod-12.cer";
const TOKEN = "https://oauth2.googleapis.com/token";
const ME = "https://games.googleapis.com/games/v1/players/me";
const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const [MINUTE, DAY] = [60_000, 86_400_000];

/* A certificate, as small as X.509 allows. */
const der = (tag: number, ...parts: (Buffer | string)[]) => {
  const body = Buffer.concat(parts.map((part) => Buffer.from(part as string)));
  const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const SHA256_RSA = der(0x30, Buffer.from("06092a864886f70d01010b0500", "hex"));
const named = (company: string) => der(0x30, der(0x31, der(0x30, Buffer.from("060355040a", "hex"), der(0x0c, company))));
const at = (time: number) => der(0x18, `${new Date(time).toISOString().replace(/[-:T]/g, "").slice(0, 14)}Z`);
async function certificate(pair: CryptoKeyPair, { company = "Apple Inc.", from = Date.now() - DAY, to = Date.now() + 500 * DAY } = {}) {
  const spki = Buffer.from((await crypto.subtle.exportKey("spki", pair.publicKey)) as ArrayBuffer);
  const inside = der(0x30, der(0xa0, Buffer.from("020102", "hex")), Buffer.from("020101", "hex"), SHA256_RSA, named("Somebody"), der(0x30, at(from), at(to)), named(company), spki);
  return der(0x30, inside, SHA256_RSA, der(0x03, Buffer.from([0]), Buffer.from(await crypto.subtle.sign(RSA, pair.privateKey, inside))));
}

let apple: CryptoKeyPair, stranger: CryptoKeyPair;
const STEAM = "https://partner.steam-api.com/";
const STEAM_KEY = "0123456789abcdef0123456789ABCDEF"; // Made up.
const PLAYER = "76561197960287930"; // The one that Valve's pages use as an example.
const TICKET = "14000000ab".repeat(20);
let asked: { url: string; sent: string; auth: string | null; key: string | null }[] = [];
let logged: string[] = [];
let served: { apple: () => Promise<Response>; token: () => Promise<Response>; me: () => Promise<Response>; steam: (url: URL) => Promise<Response>; steamKey: () => Promise<Response> };
beforeAll(async () => {
  const pair = () => crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"]) as Promise<CryptoKeyPair>;
  [apple, stranger] = await Promise.all([pair(), pair()]);
});
beforeEach(() => {
  forgetKeys();
  forgetRefusals();
  [asked, logged] = [[], []];
  served = {
    apple: async () => new Response(await certificate(apple)),
    token: async () => Response.json({ access_token: "made-up-access", refresh_token: "made-up-refresh", expires_in: 3599 }),
    me: async () => Response.json({ playerId: "g1" }),
    steam: async () => onSteam(),
    steamKey: async () => Response.json({ response: {} }),
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    asked.push({ url, sent: String(init?.body ?? ""), auth: new Headers(init?.headers).get("Authorization"), key: new Headers(init?.headers).get("x-webapi-key") });
    expect(init?.redirect).toBe("manual");
    if (url.startsWith("https://static.gc.apple.com/")) return served.apple();
    if (url === TOKEN) return served.token();
    if (url.startsWith(`${ME}?`)) return served.me();
    if (url.startsWith(`${STEAM}ISteamUserAuth/AuthenticateUserTicket/v1/?`)) return served.steam(new URL(url));
    if (url.startsWith(`${STEAM}ISteamLeaderboards/GetLeaderboardsForGame/v2/?`)) return served.steamKey();
    throw new Error("No other address is asked.");
  });
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...said) => void logged.push(said.map(String).join(" ")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** What Steam says of a good ticket, with what we never read. */
const onSteam = (steamid: unknown = PLAYER, more: object = {}) => Response.json({ response: { params: { result: "OK", steamid, ownersteamid: "76561197960265729", vacbanned: false, publisherbanned: false, ...more } } });
let n = 0;
type Game = { app: App; key: string; ip: string; workspace: string };
const actorOf = (workspace: string) => ({ user: `owner of ${workspace}`, workspace, role: "owner" as const });
const keyFor = async (app: App, workspace: string): Promise<Game> => ({ app, workspace, ip: `10.8.0.${++n}`, key: ((await addPublicKey(env.DB, actorOf(workspace), app, { name: "game", origins: [] })) as { key: string }).key });
async function studio() {
  const workspace = `game-sign-in-${++n}`;
  await madeStudio(workspace);
  await saveSignInIds(env.DB, actorOf(workspace), { google: [], apple: [] }, { google: [], apple: [BUNDLE] });
  await savePlayClient(env.DB, actorOf(workspace), CLIENT, SECRET);
  return workspace;
}
const live = async (workspace: string) => keyFor((await createApp(env.DB, actorOf(workspace), `Game ${++n}`)) as App, workspace);
const pub = async ({ key, ip }: Game, path: string, body: unknown) => {
  const res = await worker(`${SITE}/v1/public/${key}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
const nonceOf = async (game: Game, provider: string) => (await pub(game, "/sign-in/start", { provider })).body.nonce as string;
const send = async (game: Game, provider: string, token: unknown, more: object = {}) => pub(game, "/sign-in", { provider, nonce: await nonceOf(game, provider), token, ...more });
const why = ({ status, body }: { status: number; body: any }) => (status === 200 ? 200 : body.error);

type Signed = { player?: string; bundle?: string; timestamp?: number; by?: CryptoKeyPair };
async function proof({ player = "T:_0a1b2c3d", bundle = BUNDLE, timestamp = Date.now(), by = apple }: Signed = {}) {
  const salt = Buffer.from(crypto.getRandomValues(new Uint8Array(4)));
  const time = Buffer.alloc(8);
  time.writeBigUInt64BE(BigInt(timestamp));
  const signature = Buffer.from(await crypto.subtle.sign(RSA, by.privateKey, Buffer.concat([Buffer.from(player), Buffer.from(bundle), time, salt]))).toString("base64");
  return { player, bundle, key_url: KEY_URL, signature, salt: salt.toString("base64"), timestamp };
}
const steamToken = (app_id = 480, ticket = TICKET) => ({ app_id, ticket });
const code = { client_id: CLIENT, code: "4/made-up_code" };

describe("Game Center", () => {
  it("signs a player in, with one id in every game of the studio and another in each other studio", async () => {
    const [here, there] = [await studio(), await studio()];
    const [one, two, far] = [await live(here), await live(here), await live(there)];
    const { status, body } = await send(one, "game_center", await proof());
    expect([status, body]).toEqual([200, { player: expect.stringMatching(/^pl_[\w-]{32}$/), secret: expect.stringMatching(/^sr_ps_/), expires_at: expect.any(String) }]);
    expect((await send(two, "game_center", await proof())).body.player).toBe(body.player);
    expect((await send(far, "game_center", await proof())).body.player).not.toBe(body.player);
    expect((await send(one, "game_center", await proof({ player: "T:_other" }))).body.player).not.toBe(body.player);
    expect(asked.map(({ url }) => url)).toEqual([KEY_URL]); // Once for all, and nothing about the player.
  });

  it("refuses what was changed, is old, or is for another game", async () => {
    const game = await live(await studio());
    const good = await proof();
    const wrong: [object, string][] = [
      [await proof({ by: stranger }), "wrong_sign_in"],
      [{ ...good, player: "T:_somebody_else" }, "wrong_sign_in"],
      [{ ...good, timestamp: good.timestamp + 1 }, "wrong_sign_in"],
      [{ ...good, salt: "AAAAAA==" }, "wrong_sign_in"],
      [await proof({ timestamp: Date.now() - 10 * MINUTE - 1 }), "wrong_sign_in"],
      [await proof({ timestamp: Date.now() + 2 * MINUTE }), "wrong_sign_in"],
      [await proof({ bundle: "com.example.other" }), "wrong_client_id"],
      [{ ...good, key_url: "https://static.gc.apple.com.evil.example/public-key/gc-prod-12.cer" }, "bad_request"],
      [{ ...good, key_url: "https://static.gc.apple.com/public-key/../x/gc-prod-12.cer" }, "bad_request"],
      [{ ...good, key_url: "http://static.gc.apple.com/public-key/gc-prod-12.cer" }, "bad_request"],
      [{ ...good, player: "G:_0a1b2c3d" }, "bad_request"],
      // Apple puts nothing between the id and the bundle, so a dot in the id could move the border.
      [{ ...good, player: "T:_0a.com", bundle: "example.game" }, "bad_request"],
      [{ ...good, alias: "Ann" }, "bad_request"],
      [code, "bad_request"],
    ];
    for (const [token, error] of wrong) expect(why(await send(game, "game_center", token)), JSON.stringify(token)).toBe(error);
    for (const provider of ["google", "apple", "play_games"]) expect(why(await send(game, provider, good)), provider).toBe("bad_request");
    expect(why(await send(game, "game_center", "a.b.c"))).toBe("bad_request");
    expect(why(await send(game, "game_center", good))).toBe(200); // None of these used it up.
  });

  it("takes a signature once, however its bytes are written", async () => {
    const game = await live(await studio());
    const good = await proof();
    const both = await Promise.all([send(game, "game_center", good), send(game, "game_center", good)]);
    expect(both.map(why).sort()).toEqual([200, "wrong_sign_in"]);
    expect(why(await send(game, "game_center", { ...good, salt: good.salt.replace(/=+$/, ""), signature: good.signature.replace(/=+$/, "") }))).toBe("wrong_sign_in");
  });

  it("counts only a certificate of Apple that is valid now", async () => {
    const game = await live(await studio());
    for (const change of [{ to: Date.now() - DAY }, { from: Date.now() + DAY }, { company: "Apple Inc. of nowhere" }]) {
      forgetKeys();
      served.apple = async () => new Response(await certificate(apple, change));
      expect(why(await send(game, "game_center", await proof())), JSON.stringify(change)).toBe("wrong_sign_in");
    }
  });

  it("tells a certificate that does not exist from an Apple that is down", async () => {
    const game = await live(await studio());
    served.apple = async () => new Response("no", { status: 404 });
    for (let i = 0; i < 3; i++) expect(why(await send(game, "game_center", { ...(await proof()), key_url: KEY_URL.replace("12", "999") }))).toBe("wrong_sign_in");
    expect(asked).toHaveLength(1);
    expect(logged).toEqual([]);
    for (const bad of [async () => new Response("no", { status: 500 }), async () => new Response("not a certificate"), async () => Promise.reject(new Error("timed out"))]) {
      forgetKeys();
      served.apple = bad;
      expect(why(await send(game, "game_center", await proof()))).toBe("sign_in_unavailable");
    }
    expect(logged.join()).not.toMatch(/0a1b2c3d/);
  });
});

describe("Play Games", () => {
  it("exchanges the code, reads only the id, and keeps nothing else", async () => {
    const game = await live(await studio());
    const { status, body } = await send(game, "play_games", code);
    expect([status, Object.keys(body)]).toEqual([200, ["player", "secret", "expires_at"]]);
    expect(asked.map(({ url }) => url)).toEqual([TOKEN, `${ME}?fields=playerId,originalPlayerId`]);
    expect(Object.fromEntries(new URLSearchParams(asked[0]!.sent))).toEqual({ grant_type: "authorization_code", code: code.code, client_id: CLIENT, client_secret: SECRET, redirect_uri: "" });
    expect(asked[1]!.auth).toBe("Bearer made-up-access");
    expect(JSON.stringify(body) + logged.join()).not.toMatch(/made-up|g1"/);
    // Google gave the player a new id. The account stays.
    served.me = async () => Response.json({ playerId: "a_new", originalPlayerId: "g1" });
    expect((await send(game, "play_games", code)).body.player).toBe(body.player);
    served.me = async () => Response.json({ playerId: "a_new" });
    expect((await send(game, "play_games", code)).body.player).not.toBe(body.player);
  });

  it("says whether the code, the studio's client or Google is at fault", async () => {
    const game = await live(await studio());
    const failing = (status: number, error: string) => async () => Response.json({ error, error_description: "secret-detail" }, { status });
    for (const [answer, error] of [
      [failing(400, "invalid_grant"), "wrong_sign_in"],
      [failing(401, "invalid_client"), "play_games_refused"],
      [failing(400, "redirect_uri_mismatch"), "play_games_refused"],
      [failing(503, "x"), "sign_in_unavailable"],
      [failing(429, "x"), "sign_in_unavailable"],
      [async () => Promise.reject(new Error("timed out")), "sign_in_unavailable"],
      [async () => new Response("<html>"), "sign_in_unavailable"],
    ] as const) {
      served.token = answer;
      expect(why(await send(game, "play_games", code))).toBe(error);
    }
    served.token = async () => Response.json({ access_token: "made-up-access" });
    for (const [answer, error] of [
      [failing(403, "x"), "play_games_refused"], // The API is not turned on.
      [failing(500, "x"), "sign_in_unavailable"],
      [async () => Response.json({}), "sign_in_unavailable"],
    ] as const) {
      served.me = answer;
      expect(why(await send(game, "play_games", code))).toBe(error);
    }
    expect(logged.join()).not.toMatch(/secret-detail|made-up/);
    const before = asked.length;
    expect(why(await send(game, "play_games", { ...code, client_id: "999999-zzzzzzzzzzzz.apps.googleusercontent.com" }))).toBe("wrong_client_id");
    for (const bad of [{ ...code, code: "a b" }, { ...code, secret: "x" }, { code: "x" }, "a.b.c", await proof()]) expect(why(await send(game, "play_games", bad))).toBe("bad_request");
    expect(asked).toHaveLength(before); // Google hears of none of these.
  });

  it("holds the secret sealed, for its own studio and client", async () => {
    const [here, there] = [await studio(), await studio()];
    const { sealed } = (await env.DB.prepare("SELECT sealed FROM play_games_client WHERE workspace = ?").bind(here).first<{ sealed: string }>())!;
    expect(sealed).not.toContain(SECRET);
    expect(openPlaySecret(here, CLIENT, sealed)).toBe(SECRET);
    expect(openPlaySecret(there, CLIENT, sealed)).toBeNull();
    expect(openPlaySecret(here, "999999.apps.googleusercontent.com", sealed)).toBeNull();
    // A copy of the studio has the public id only.
    let lines = "";
    for await (const some of studioLines(env, { id: here, name: "Here" })) lines += `${some.join("\n")}\n`;
    expect(JSON.parse(lines.split("\n")[0]!).studio.sign_in).toEqual({ google: [], apple: [BUNDLE], play_games: [CLIENT], steam: [] });
    expect(lines).not.toMatch(new RegExp(`${SECRET}|${sealed}`));
    await deleteStudio(env, here);
    expect(await env.DB.prepare("SELECT workspace FROM play_games_client WHERE workspace IN (?, ?)").bind(here, there).all().then(({ results }) => results)).toEqual([{ workspace: there }]);
  });
});

it("needs the ids first in a live app, and takes a made-up player in a test app", async () => {
  const workspace = `game-sign-in-${++n}`;
  await madeStudio(workspace);
  const game = await live(workspace);
  const test = await keyFor((await createTestApp(env, actorOf(workspace), game.app)) as App, workspace);
  const ids = new Set<string>();
  for (const provider of ["game_center", "play_games", "steam"]) {
    expect(why(await pub(game, "/sign-in/start", { provider }))).toBe("sign_in_not_set_up");
    ids.add((await send(test, provider, "test:ann")).body.player);
    expect(why(await send(test, provider, provider === "steam" ? steamToken() : provider === "play_games" ? code : await proof()))).toBe("sign_in_not_set_up");
  }
  expect(ids.size).toBe(3);
  expect(asked).toEqual([]);
});

describe("the settings of Play Games", () => {
  it("take a secret from an owner or an admin, and never give it back", async () => {
    const [ann, eve] = [new Person("ann-play@people.example"), new Person("eve-play@people.example")];
    await Promise.all([ann.signIn(), eve.signIn()]);
    const ws = (await env.DB.prepare('SELECT workspace FROM member JOIN "user" u ON u.id = user WHERE email = ?').bind(ann.email).first<string>("workspace"))!;
    const call = api(`/api/studios/${ws}/`);
    const at = "play-games";
    const put = (who: Person, body: object) => call(who, "PUT", at, body);
    expect((await put(eve, { client_id: CLIENT, secret: SECRET })).status).toBe(404);
    const saved = await put(ann, { client_id: CLIENT, secret: SECRET });
    expect([saved.status, saved.body]).toEqual([200, { play_games: [CLIENT] }]);
    expect((await put(ann, { client_id: CLIENT, secret: `${SECRET}-2` })).body).toEqual({ play_games: [CLIENT] });
    expect((await call(ann, "GET", "sign-in")).body).toEqual({ google: [], apple: [], play_games: [CLIENT], steam: [] });
    for (const bad of [{ client_id: CLIENT }, { client_id: CLIENT, secret: "short" }, { client_id: SECRET, secret: SECRET }, { client_id: CLIENT, secret: CLIENT }]) expect((await put(ann, bad)).status).toBe(400);
    for (let i = 1; i < 10; i++) expect((await put(ann, { client_id: `${100000 + i}.apps.googleusercontent.com`, secret: SECRET })).status).toBe(200);
    expect(why(await put(ann, { client_id: "200000.apps.googleusercontent.com", secret: SECRET }))).toBe("too_many_play_games");
    expect((await put(ann, { client_id: CLIENT, secret: `${SECRET}-3` })).status).toBe(200); // A new secret still fits.
    expect((await call(eve, "DELETE", at, { client_id: CLIENT })).status).toBe(404);
    expect((await call(ann, "DELETE", at, { client_id: CLIENT })).body.play_games).toHaveLength(9);
    expect((await waysOf(env.DB, ws)).play_games).not.toContain(CLIENT);
    const { results } = await env.DB.prepare("SELECT what FROM trail WHERE workspace = ?").bind(ws).all();
    expect(JSON.stringify(results)).toContain(`+play_games:${CLIENT}`);
    expect(JSON.stringify(results)).not.toContain(SECRET);
  });
});

describe("Steam", () => {
  const steamStudio = async (...apps: number[]) => {
    const workspace = await studio();
    for (const app of apps.length ? apps : [480]) expect(await saveSteamKey(env, actorOf(workspace), app, STEAM_KEY)).toBeNull();
    asked = [];
    return workspace;
  };
  const checks = () => asked.filter(({ url }) => url.includes("AuthenticateUserTicket"));
  const server = async (game: Game, body: unknown, secret: string) => {
    const res = await worker(`${SITE}/v1/sign-in`, { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any, wait: res.headers.get("Retry-After") };
  };
  const taken = (name: string) => env.DB.prepare("SELECT value FROM verification WHERE id = ?").bind(name).first<string>("value").then(Number);
  const fill = (name: string, value: number) => env.DB.prepare("INSERT OR REPLACE INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES (?1, ?1, ?2, '9999-01-01T00:00:00.000Z', '', '')").bind(name, String(value)).run();

  it("signs a player in, with one id in every game of the studio and another in each other studio", async () => {
    const [here, there] = [await steamStudio(), await steamStudio()];
    const [one, two, far] = [await live(here), await live(here), await live(there)];
    const start = (await pub(one, "/sign-in/start", { provider: "steam" })).body;
    expect(Object.keys(start)).toEqual(["nonce", "expires_at", "identity"]);
    expect(start.identity).toMatch(/^[0-9a-f]{24}$/);
    expect(Object.keys((await pub(one, "/sign-in/start", { provider: "apple" })).body)).toEqual(["nonce", "expires_at"]);
    const { status, body } = await pub(one, "/sign-in", { provider: "steam", nonce: start.nonce, token: steamToken() });
    expect([status, body]).toEqual([200, { player: expect.stringMatching(/^pl_[\w-]{32}$/), secret: expect.stringMatching(/^sr_ps_/), expires_at: expect.any(String) }]);
    // The address has this ticket and the identity of this nonce. The key is in the header only.
    expect(asked).toHaveLength(1);
    const { origin, pathname, searchParams } = new URL(asked[0]!.url);
    expect([origin, pathname, Object.fromEntries(searchParams)]).toEqual([STEAM.slice(0, -1), "/ISteamUserAuth/AuthenticateUserTicket/v1/", { appid: "480", ticket: TICKET, identity: start.identity }]);
    expect(asked[0]!.key).toBe(STEAM_KEY);
    expect(asked[0]!.url).not.toContain(STEAM_KEY);

    expect((await send(two, "steam", steamToken())).body.player).toBe(body.player);
    expect((await send(far, "steam", steamToken())).body.player).not.toBe(body.player);
    served.steam = async () => onSteam("76561197960287931");
    expect((await send(one, "steam", steamToken())).body.player).not.toBe(body.player);
    // The one who plays counts, whoever owns the game, and a ban is not read.
    served.steam = async () => onSteam(PLAYER, { ownersteamid: "76561197960287932", vacbanned: true, publisherbanned: true });
    expect((await send(one, "steam", steamToken())).body.player).toBe(body.player);
    const { results } = await env.DB.prepare("SELECT * FROM verification").all();
    expect(JSON.stringify([results, body, logged])).not.toMatch(new RegExp(`7656119|${TICKET}|${STEAM_KEY}`, "i"));
  });

  it("takes a nonce once, also when the same ticket comes twice at the same moment and Steam says yes to both", async () => {
    const workspace = await steamStudio();
    const game = await live(workspace);
    const nonce = await nonceOf(game, "steam");
    const both = await Promise.all([1, 2].map(() => pub(game, "/sign-in", { provider: "steam", nonce, token: steamToken() })));
    expect(both.map(why).sort()).toEqual([200, "wrong_nonce"]);
    expect(await taken(`steam refused ${workspace} 480`)).toBe(1); // A good ticket sent again and again is junk too.
    // Another nonce is another identity, and Steam refuses the old ticket for it.
    const first = checks()[0]!.url;
    served.steam = async (url) => (url.href === first ? onSteam() : Response.json({ response: { error: { errorcode: 101, errordesc: "Invalid ticket" } } }));
    expect(why(await send(game, "steam", steamToken()))).toBe("wrong_sign_in");
    // A nonce of another provider, and of another app of the studio.
    expect(why(await pub(game, "/sign-in", { provider: "steam", nonce: await nonceOf(game, "apple"), token: steamToken() }))).toBe("wrong_nonce");
    expect(why(await pub(game, "/sign-in", { provider: "steam", nonce: await nonceOf(await live(workspace), "steam"), token: steamToken() }))).toBe("wrong_nonce");
  });

  it("asks only for the Steam apps of the studio, each with its own key", async () => {
    const [here, there] = [await steamStudio(480), await steamStudio(570)];
    const other = "f".repeat(32);
    await saveSteamKey(env, actorOf(here), 730, other);
    asked = [];
    const game = await live(here);
    expect(why(await send(game, "steam", steamToken(570)))).toBe("wrong_client_id");
    expect(asked).toEqual([]);
    expect(why(await send(game, "steam", steamToken(730)))).toBe(200);
    expect(asked[0]!.key).toBe(other);
    // A row that was moved to another studio, or to another app, opens nothing.
    await env.DB.prepare("UPDATE OR REPLACE steam_app SET workspace = ? WHERE workspace = ?").bind(here, there).run();
    await env.DB.prepare("UPDATE steam_app SET steam_app = 10 WHERE workspace = ? AND steam_app = 730").bind(here).run();
    for (const app of [570, 10]) expect(why(await send(game, "steam", steamToken(app)))).toBe("wrong_client_id");
  });

  it("refuses a token of the wrong form before Steam hears of it", async () => {
    const game = await live(await steamStudio());
    const good = steamToken();
    for (const bad of [{ ...good, ticket: "abc" }, { ...good, ticket: "a".repeat(41) }, { ...good, ticket: "zz".repeat(30) }, { ...good, ticket: "ab".repeat(2561) }, { ...good, app_id: 0 }, { ...good, app_id: 4294967296 }, { ...good, app_id: "480" }, { ...good, steamid: PLAYER }, { ticket: TICKET }, "a.b.c", code])
      expect(why(await send(game, "steam", bad)), JSON.stringify(bad).slice(0, 80)).toBe("bad_request");
    for (const provider of ["google", "apple", "game_center", "play_games"]) expect(why(await send(game, provider, good)), provider).toBe("bad_request");
    expect(why(await send(game, "steam", "test:ann"))).toBe("wrong_sign_in"); // Only a test app takes one.
    expect(asked).toEqual([]);
    expect(why(await send(game, "steam", steamToken(480, "ab".repeat(2560))))).toBe(200);
  });

  it("says whose fault it is, fails closed on what it does not know, and leaves the nonce good when Steam is down", async () => {
    const game = await live(await steamStudio());
    const nonce = await nonceOf(game, "steam");
    const go = () => pub(game, "/sign-in", { provider: "steam", nonce, token: steamToken() });
    const status = (code: number) => async () => Response.json({ secret: "detail" }, { status: code });
    const said = (body: unknown) => async () => Response.json(body);
    const cases: [() => Promise<Response>, string][] = [
      [status(400), "wrong_sign_in"],
      [said({ response: { error: { errorcode: 101, errordesc: "Invalid ticket" } } }), "wrong_sign_in"],
      ...[429, 500, 503, 404, 405].map((code): [() => Promise<Response>, string] => [status(code), "sign_in_unavailable"]),
      [async () => new Response(null, { status: 302, headers: { Location: "https://elsewhere.example/" } }), "sign_in_unavailable"],
      [async () => Promise.reject(new Error(`timed out ${TICKET}`)), "sign_in_unavailable"],
      [async () => new Response("<html>"), "sign_in_unavailable"],
      [said({}), "sign_in_unavailable"],
      [said({ response: {} }), "sign_in_unavailable"],
      [said({ response: { params: { steamid: PLAYER } } }), "sign_in_unavailable"], // No word that it is good.
      [async () => onSteam(PLAYER, { result: "Fail" }), "sign_in_unavailable"],
      [async () => onSteam(Number(PLAYER)), "sign_in_unavailable"], // As a number it lost its last digits.
      [async () => onSteam("0"), "sign_in_unavailable"],
      [async () => onSteam(PLAYER, { more: "x".repeat(5000) }), "sign_in_unavailable"],
    ];
    for (const [answer, error] of cases) {
      served.steam = answer;
      expect(why(await go()), String(answer)).toBe(error);
    }
    await vi.waitFor(() => expect(logged.join()).toContain("steam_answer_unknown"));
    expect(logged.join()).not.toMatch(new RegExp(`detail|7656119|${TICKET}|${STEAM_KEY}`, "i"));
    served.steam = async () => onSteam();
    expect(why(await go())).toBe(200); // The same nonce and ticket, after all of that.
  });

  it("does not ask again for a minute after Steam refused the key, and a new key is asked at once", async () => {
    const workspace = await steamStudio();
    const game = await live(workspace);
    for (const code of [401, 403]) {
      forgetRefusals();
      asked = [];
      served.steam = async () => new Response(null, { status: code });
      for (let i = 0; i < 3; i++) expect(why(await send(game, "steam", steamToken()))).toBe("steam_refused");
      expect(asked).toHaveLength(1);
    }
    expect(await saveSteamKey(env, actorOf(workspace), 480, STEAM_KEY)).toBe("steam_refused"); // Nor for a save.
    expect(asked).toHaveLength(1);
    served.steam = async () => onSteam();
    expect(await saveSteamKey(env, actorOf(workspace), 480, "e".repeat(32))).toBeNull();
    expect(why(await send(game, "steam", steamToken()))).toBe(200);
    await saveSteamKey(env, actorOf(workspace), 730, "d".repeat(32));
    await dropSteamKey(env, actorOf(workspace), 480);
    expect(why(await send(game, "steam", steamToken()))).toBe("wrong_client_id");
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + MINUTE + 1000 });
    expect(await saveSteamKey(env, actorOf(workspace), 480, STEAM_KEY)).toBeNull();
  });

  it("keeps the server's checks apart from those of games, which open by the hour", async () => {
    const workspace = await steamStudio();
    const game = await live(workspace);
    const secret = await secretFor(actorOf(workspace), game.app);
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(new Date().setUTCHours(24, 5, 0, 0)) });
    await fill(`steam games ${workspace} 480`, 9_999);
    expect(why(await send(game, "steam", steamToken()))).toBe(200); // The last one of the first hour.
    asked = [];
    const full = await worker(`${SITE}/v1/public/${game.key}/sign-in`, { method: "POST", headers: { "CF-Connecting-IP": game.ip }, body: JSON.stringify({ provider: "steam", nonce: await nonceOf(game, "steam"), token: steamToken() }) });
    expect([full.status, full.headers.get("Retry-After"), ((await full.json()) as any).error]).toEqual([429, String(55 * 60), "steam_busy"]);
    expect(asked).toEqual([]);
    // The server is not stopped by it, and has an end of its own.
    const body = async () => ({ provider: "steam", nonce: await nonceOf(game, "steam"), token: steamToken() });
    expect((await server(game, await body(), secret)).status).toBe(200);
    expect(await taken(`steam server ${workspace} 480`)).toBe(1);
    expect(await taken(`steam games ${workspace} 480`)).toBe(10_000);
    await fill(`steam server ${workspace} 480`, 10_000);
    const said = await server(game, await body(), secret);
    expect([said.status, said.body.error, Number(said.wait)]).toEqual([429, "steam_busy", (23 * 60 + 55) * 60]);
    // The next hour opens more for games.
    vi.setSystemTime(Date.now() + 60 * MINUTE);
    expect(why(await send(game, "steam", steamToken()))).toBe(200);
  });

  it("gives one visitor few tries while Steam refuses many, and never the server", async () => {
    const workspace = await steamStudio();
    const game = await live(workspace);
    const secret = await secretFor(actorOf(workspace), game.app);
    const limit = countingLimit("LIMIT_STEAM", 1);
    served.steam = async () => Response.json({ response: { error: { errorcode: 101 } } });
    expect(why(await send(game, "steam", steamToken()))).toBe("wrong_sign_in");
    expect(await taken(`steam refused ${workspace} 480`)).toBe(1);
    expect(limit).not.toHaveBeenCalled();
    await fill(`steam refused ${workspace} 480`, 100);
    expect(why(await send(game, "steam", steamToken()))).toBe("wrong_sign_in");
    asked = [];
    expect(why(await send(game, "steam", steamToken()))).toBe("slow_down");
    expect(asked).toEqual([]);
    served.steam = async () => onSteam();
    expect(why(await send({ ...game, ip: "10.9.0.1" }, "steam", steamToken()))).toBe(200); // Somebody else.
    for (let i = 0; i < 2; i++) expect((await server(game, { provider: "steam", nonce: await nonceOf(game, "steam"), token: steamToken() }, secret)).status).toBe(200);
    expect(await taken(`steam refused ${workspace} 480`)).toBe(100);
  });

  it("is not for a game made for children", async () => {
    const game = await live(await steamStudio());
    const nonce = await nonceOf(game, "steam");
    await env.DB.prepare("INSERT INTO profile (app, words, screenshots, created, changed) VALUES (?, '{\"type\":\"game\",\"name\":\"Nest\",\"for_children\":true}', '[]', 0, 0)").bind(game.app.id).run();
    expect(why(await pub(game, "/sign-in/start", { provider: "steam" }))).toBe("not_for_children");
    expect(why(await pub(game, "/sign-in", { provider: "steam", nonce, token: steamToken() }))).toBe("not_for_children");
    expect(asked).toEqual([]);
  });

  it("holds the key sealed, in no copy, and lets it go with the studio", async () => {
    const [here, there] = [await steamStudio(), await steamStudio()];
    const { sealed } = (await env.DB.prepare("SELECT sealed FROM steam_app WHERE workspace = ?").bind(here).first<{ sealed: string }>())!;
    expect(sealed).not.toContain(STEAM_KEY);
    expect([openSteamKey(here, 480, sealed), openSteamKey(there, 480, sealed), openSteamKey(here, 730, sealed), openPlaySecret(here, "480", sealed)]).toEqual([STEAM_KEY, null, null, null]);
    let lines = "";
    for await (const some of studioLines(env, { id: here, name: "Here" })) lines += `${some.join("\n")}\n`;
    expect(JSON.parse(lines.split("\n")[0]!).studio.sign_in.steam).toEqual([480]);
    expect(lines).not.toMatch(new RegExp(`${STEAM_KEY}|${sealed}`));
    await deleteStudio(env, here);
    expect(await env.DB.prepare("SELECT workspace FROM steam_app WHERE workspace IN (?, ?)").bind(here, there).all().then(({ results }) => results)).toEqual([{ workspace: there }]);
  });

  it("takes a key from an owner or an admin only, asks Steam first, and never gives it back", async () => {
    const [ann, eve, max] = [new Person("ann-steam@people.example"), new Person("eve-steam@people.example"), new Person("max-steam@people.example")];
    for (const person of [ann, eve, max]) await person.signIn();
    const ws = (await env.DB.prepare('SELECT workspace FROM member JOIN "user" u ON u.id = user WHERE email = ?').bind(ann.email).first<string>("workspace"))!;
    await env.DB.prepare(`INSERT INTO member SELECT ?, id, 'member', 1 FROM "user" WHERE email = ?`).bind(ws, max.email).run();
    const call = async (who: Person, method: string, body?: object, path = "steam") => {
      const res = await who.open(`/api/studios/${ws}/${path}`, { method, body: body && JSON.stringify(body), headers: { "Content-Type": "application/json", Origin: SITE, "Sec-Fetch-Mode": "cors" } });
      return { status: res.status, body: (await res.json()) as any };
    };
    const one = { app_id: 480, key: STEAM_KEY };
    const free = () => env.DB.prepare("DELETE FROM verification WHERE id LIKE 'steam keys%'").run();
    await free();
    for (const [who, status] of [[eve, 404], [max, 403]] as const) for (const method of ["PUT", "DELETE"]) expect((await call(who, method, method === "PUT" ? one : { app_id: 480 })).status, method).toBe(status);
    for (const bad of [{ app_id: 480 }, { ...one, key: "short" }, { ...one, key: `${STEAM_KEY}0` }, { ...one, key: "g".repeat(32) }, { ...one, app_id: "480" }, { ...one, app: "x" }]) expect((await call(ann, "PUT", bad)).status).toBe(400);
    expect(asked).toEqual([]);

    for (const [answer, status, error] of [
      [async () => new Response(null, { status: 403 }), 409, "steam_refused"],
      [async () => new Response(null, { status: 400 }), 409, "steam_refused"],
      [async () => new Response(null, { status: 500 }), 503, "steam_unavailable"],
      [async () => new Response(null, { status: 302 }), 503, "steam_unavailable"],
      [async () => Promise.reject(new Error("timed out")), 503, "steam_unavailable"],
    ] as const) {
      forgetRefusals();
      served.steamKey = answer;
      const said = await call(ann, "PUT", one);
      expect([said.status, said.body.error]).toEqual([status, error]);
    }
    expect((await call(ann, "GET", undefined, "sign-in")).body.steam).toEqual([]);
    served.steamKey = async () => new Response("x".repeat(100_000));
    asked = [];
    expect(await call(ann, "PUT", one)).toEqual({ status: 200, body: { steam: [480] } });
    expect([asked[0]!.url, asked[0]!.key]).toEqual([`${STEAM}ISteamLeaderboards/GetLeaderboardsForGame/v2/?appid=480`, STEAM_KEY]);
    expect((await call(ann, "PUT", { ...one, key: "c".repeat(32) })).body).toEqual({ steam: [480] });
    expect((await call(ann, "GET", undefined, "sign-in")).body).toEqual({ google: [], apple: [], play_games: [], steam: [480] });

    // Ten tries a day for the studio. Then Steam is not asked, and the count of the copy stays as it is.
    asked = [];
    for (let i = 7; i < 10; i++) expect((await call(ann, "PUT", { ...one, app_id: i })).status).toBe(200);
    expect(why(await call(ann, "PUT", { ...one, app_id: 99 }))).toBe("too_many_steam_tries");
    expect(asked).toHaveLength(3);
    expect(await taken("steam keys")).toBe(10);
    await free();
    await fill("steam keys", 50);
    expect(why(await call(ann, "PUT", { ...one, app_id: 99 }))).toBe("too_many_steam_tries");
    expect(asked).toHaveLength(3);
    await free();
    for (let i = 1; i < 7; i++) expect((await call(ann, "PUT", { ...one, app_id: i })).status).toBe(200);
    expect(why(await call(ann, "PUT", { ...one, app_id: 99 }))).toBe("too_many_steam_apps");
    expect((await call(ann, "PUT", one)).status).toBe(200); // A new key still fits.

    // A studio that closes takes none, and still lets one go.
    await env.DB.prepare("UPDATE workspace SET state = 'closing' WHERE id = ?").bind(ws).run();
    expect((await call(ann, "PUT", one)).status).toBe(403);
    expect((await call(ann, "DELETE", { app_id: 480 })).body.steam).toHaveLength(9);
    const { results } = await env.DB.prepare("SELECT what FROM trail WHERE workspace = ?").bind(ws).all();
    expect(JSON.stringify(results)).toContain("+steam:480");
    expect(JSON.stringify([results, logged])).not.toMatch(new RegExp(`${STEAM_KEY}|c{32}`));
  });
});
