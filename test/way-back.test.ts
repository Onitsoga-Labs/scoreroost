import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { openBy } from "../worker/app-object/day";
import { guestCode } from "../worker/app-object/made";
import type { Store } from "../worker/app-object/store";
import { type App, createTestApp } from "../worker/apps";
import { guide } from "../worker/guide";
import { addPublicKey, guestOfSecret } from "../worker/public-keys";
import { mayGoBack } from "../worker/sign-in-words";
import { SITE, countingLimit, liveApp, madeStudio, secretFor, worker } from "./agent";
import { limitRows, room } from "./room";

/* The way back into the game after a sign-in in the browser, the wait for a name after a deletion, and a report of a name from a game that draws its own board. */

const DAY = 86_400_000;
type Game = { app: App; key: string; secret: string; workspace: string };
type Player = { player: string; secret: string; expires_at?: string };
type Said = { status: number; body: any; text: string; headers: Headers };
let n = 0;
const actorOf = (workspace: string) => ({ user: `owner of ${workspace}`, workspace, role: "owner" as const });
const send = async (url: string, method: string, body?: unknown, bearer?: string, more: Record<string, string> = {}): Promise<Said> => {
  const headers = { "Content-Type": "application/json", "Idempotency-Key": `w${++n}`, "CF-Connecting-IP": `10.77.${(n >> 8) & 255}.${n & 255}`, ...(bearer && { Authorization: `Bearer ${bearer}` }), ...more };
  const res = await worker(`${SITE}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined, text, headers: res.headers };
};
const pub = ({ key }: Pick<Game, "key">, method: string, path: string, body?: unknown, bearer?: string, more?: Record<string, string>) => send(`/v1/public/${key}${path}`, method, body, bearer, more);
const server = ({ secret }: Pick<Game, "secret">, method: string, path: string, body?: unknown) => send(`/v1${path}`, method, body, secret);
const why = ({ status, body }: Said) => [status, body?.error];
const inside = <T>({ app }: { app: App }, run: (store: Store) => T) => runInDurableObject(appObject(env, app), ({ store }) => run(store));

const RETURNS = ["https://game.example/signed-in", "https://game.example/back?from=play", "com.example.game:/signed-in", "http://127.0.0.1/signed-in"];
const SETUP = {
  boards: [{ key: "arcade", title: "Arcade", mode: "best", public: true, unchecked: true, most: 1000, run_code: true, least_seconds: 1 }, { key: "best", title: "Best", mode: "best", public: true }],
  privacy_url: "https://game.example/privacy",
  saves: { from: "game" },
  names: { from: "everyone" },
  sign_in: { contact: "help@game.example", page: { ways: ["email"], returns: RETURNS } },
};
/** A test app, where a made-up token signs a player in. The way back is the same in a live one. */
async function newGame({ workspace, setup = {} }: { workspace?: string; setup?: object } = {}): Promise<Game> {
  const at = workspace ?? `way-back-${++n}`;
  if (!workspace) await madeStudio(at);
  const { app: live } = await liveApp(actorOf(at), { name: `Nest ${++n}` });
  const app = (await createTestApp(env, actorOf(at), live)) as App;
  const { key } = (await addPublicKey(env.DB, actorOf(at), app, { name: "game", origins: ["https://game.example"] })) as { key: string };
  const game = { app, key, secret: await secretFor(actorOf(at), app), workspace: at };
  const said = await server(game, "POST", "/setup", { ...SETUP, ...setup });
  expect([said.status, said.body.saved, said.text]).toEqual([200, true, expect.any(String)]);
  return game;
}
const enter = async (game: Game, name: string, guest?: string): Promise<Player> => {
  const { nonce } = (await pub(game, "POST", "/sign-in/start", { provider: "google" })).body;
  const said = await pub(game, "POST", "/sign-in", { provider: "google", nonce, token: `test:${name}`, ...(guest && { guest }) });
  expect(said.status).toBe(200);
  return said.body;
};
const guestOf = async (game: Game, score?: number): Promise<Player> => {
  const guest = (await pub(game, "POST", "/players", {})).body as Player;
  if (score !== undefined) await server(game, "POST", "/events", { player: guest.player, occurred_at: new Date().toISOString(), scores: [{ board: "best", score }] });
  return guest;
};
/** What a game makes before it opens the browser. */
const start = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};
const codeOf = async (game: Game, { secret }: Player, challenge: string, back = RETURNS[0]!) => {
  const said = await pub(game, "POST", "/move-code", { back, challenge }, secret);
  expect(said.status, said.text).toBe(200);
  return said.body.code as string;
};
const typedOf = async (game: Game, { secret }: Player) => (await pub(game, "POST", "/move-code", {}, secret)).body.code as string;
const move = (game: Game, body: object) => pub(game, "POST", "/moves", body);
const scoreOf = async (game: Game, player: string) => (await server(game, "GET", `/players/${player}`)).body.entries?.[0]?.score;
const codes = (game: Game) => inside(game, (store) => store.all<{ kind: string }>("SELECT kind FROM move_code ORDER BY kind").map(({ kind }) => kind));
const WRONG = [404, "wrong_move_code"];

beforeEach(() => void vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No address is asked.")));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the address that a player goes back to", () => {
  it("is one of the list, letter by letter, and only the port of this computer is free", () => {
    for (const back of [...RETURNS, "http://127.0.0.1:1/signed-in", "http://127.0.0.1:49152/signed-in", "http://127.0.0.1:65535/signed-in"]) expect([back, mayGoBack(RETURNS, back)]).toEqual([back, true]);
    for (const back of [
      "https://game.example/", "https://game.example/other", "https://game.example/signed-in/", "https://game.example/signed-in?x=1", "https://game.example/signed-in#x", "https://game.example/signed-in/../signed-in", "https://game.example/Signed-in",
      "https://GAME.example/signed-in", "https://game.example:443/signed-in", "https://game.example:8443/signed-in", "http://game.example/signed-in", "https://game.example.evil.example/signed-in", "https://game.example@evil.example/signed-in", " https://game.example/signed-in", "https://game.example/signed-in\n",
      "javascript:alert(1)", "intent://signed-in#Intent;scheme=com.example.game;end", "data:text/html,x", "com.example.game:/other", "com.example.games:/signed-in", "com.example.game://signed-in",
      "http://127.0.0.1:0/signed-in", "http://127.0.0.1:080/signed-in", "http://127.0.0.1:65536/signed-in", "http://127.0.0.1:/signed-in", "http://127.0.0.1:123/other", "http://127.0.0.1:123@evil.example/signed-in", "http://127.0.0.1:123/signed-in\n", "https://127.0.0.1:123/signed-in", "http://localhost:123/signed-in", "http://[::1]:123/signed-in", "http://127.0.0.2:123/signed-in", "",
    ])
      expect([back, mayGoBack(RETURNS, back)]).toEqual([back, false]);
    expect(mayGoBack(undefined, RETURNS[0]!)).toBe(false);
    expect(mayGoBack([RETURNS[0]!], "http://127.0.0.1:123/signed-in")).toBe(false);
  });

  it("is looked at before there is a code, and a website of the public key is no such address", async () => {
    const game = await newGame();
    const ann = await enter(game, "ann");
    const { challenge } = start();
    for (const back of ["https://game.example/anything", "https://game.example", "javascript:alert(1)", "http://127.0.0.1:5000/other"]) {
      const said = await pub(game, "POST", "/move-code", { back, challenge }, ann.secret, { Origin: "https://game.example" });
      expect(why(said)).toEqual([409, "wrong_return"]);
      expect(said.text).not.toContain(back);
    }
    expect(await codes(game)).toEqual([]);
    for (const back of [...RETURNS, "http://127.0.0.1:49152/signed-in"]) expect(await codeOf(game, ann, challenge, back)).toMatch(/^[A-HJ-NP-Z2-9]{26}$/);
    expect(await codes(game)).toEqual(["back"]); // A new one takes the place of the one before.

    // Without the page there is no list.
    expect((await server(game, "POST", "/setup", { sign_in: { page: null } })).status).toBe(200);
    expect(why(await pub(game, "POST", "/move-code", { back: RETURNS[0], challenge }, ann.secret))).toEqual([409, "wrong_return"]);
  });

  it("comes with a challenge, both or none", async () => {
    const game = await newGame();
    const ann = await enter(game, "ann");
    const { challenge } = start();
    for (const body of [{ back: RETURNS[0] }, { challenge }, { back: RETURNS[0], challenge: `${challenge}=` }, { back: RETURNS[0], challenge: "a".repeat(42) }, { back: RETURNS[0], challenge: `${"a".repeat(42)}b` }, { back: RETURNS[0], challenge, method: "plain" }])
      expect(why(await pub(game, "POST", "/move-code", body, ann.secret))).toEqual([400, "bad_request"]);
    expect(why(await pub(game, "POST", "/move-code", { back: RETURNS[0], challenge }, "sr_ps_wrong"))).toEqual([401, "bad_player_secret"]);
    expect(await codes(game)).toEqual([]);
  });
});

describe("a code that came back from the browser", () => {
  it("opens the account once, with the verifier only", async () => {
    const game = await newGame();
    const ann = await enter(game, "ann");
    const { verifier, challenge } = start();
    const code = await codeOf(game, ann, challenge);
    // A right code without the right verifier is the same as a code that never was, and it stays good.
    const never = await move(game, { code: "A".repeat(26), verifier });
    for (const body of [{ code }, { code, verifier: start().verifier }]) {
      const said = await move(game, body);
      expect([said.status, said.text, [...said.headers].sort()]).toEqual([404, never.text, [...never.headers].sort()]);
    }
    expect(why(await server(game, "POST", "/move-code", { code }))).toEqual(WRONG); // Nor does the developer's server open it.
    for (const verifier of ["short", "a".repeat(129), "ä".repeat(43)]) expect(why(await move(game, { code, verifier }))).toEqual([400, "bad_request"]);

    const { status, body } = await move(game, { code, verifier });
    expect([status, Object.keys(body).sort(), body.player, body.expires_at]).toEqual([200, ["expires_at", "player", "secret"], ann.player, ann.expires_at]); // The end of the first secret.
    expect((await pub(game, "GET", "/player/name", undefined, body.secret)).status).toBe(200);
    expect(why(await move(game, { code, verifier }))).toEqual(WRONG);
  });

  it("is no typed code, and a typed code is none of these", async () => {
    const game = await newGame();
    const ann = await enter(game, "ann");
    const { verifier } = start();
    const typed = await typedOf(game, ann);
    expect(typed).toHaveLength(8);
    expect(why(await move(game, { code: typed, verifier }))).toEqual(WRONG);
    expect((await move(game, { code: typed })).status).toBe(200);
  });

  it("is won by one of 20 that ask at once", async () => {
    const game = await newGame();
    const { verifier, challenge } = start();
    const code = await codeOf(game, await enter(game, "ann"), challenge);
    const said = await Promise.all(Array.from({ length: 20 }, () => move(game, { code, verifier })));
    expect(said.map(({ status }) => status).sort()).toEqual([200, ...Array(19).fill(404)]);
  });

  it("ends after 10 minutes, with the secrets of the player, with a removed sign-in, a join and the player", async () => {
    const game = await newGame();
    const { verifier, challenge } = start();
    const gone = async (code: string) => expect(why(await move(game, { code, verifier }))).toEqual(WRONG);

    let ann = await enter(game, "ann");
    let code = await codeOf(game, ann, challenge);
    vi.setSystemTime(Date.now() + 10 * 60_000 + 1);
    await gone(code);
    vi.useRealTimers();

    code = await codeOf(game, ann, challenge);
    expect((await server(game, "POST", `/players/${ann.player}/end-secrets`, {})).body).toMatchObject({ ended: true });
    await gone(code);

    // A sign-in that was joined is taken away again.
    ann = await enter(game, "ann");
    const proof = async (provider: string, name: string) => ({ provider, nonce: (await pub(game, "POST", "/sign-in/start", { provider })).body.nonce, token: `test:${name}` });
    expect((await server(game, "POST", `/players/${ann.player}/sign-ins`, await proof("apple", "ann-too"))).status).toBe(200);
    code = await codeOf(game, ann, challenge);
    expect((await pub(game, "POST", "/sign-in/unlink", { ...(await proof("google", "ann")), remove: "newer" })).status).toBe(200);
    await gone(code);

    // An account that goes into another one.
    const bob = await enter(game, "bob");
    code = await codeOf(game, bob, challenge);
    expect((await server(game, "POST", `/players/${(await enter(game, "cid")).player}/sign-ins`, await proof("google", "bob"))).body).toMatchObject({ player: expect.any(String) });
    await gone(code);

    const dan = await enter(game, "dan");
    code = await codeOf(game, dan, challenge);
    expect((await pub(game, "DELETE", "/player", undefined, dan.secret)).body).toEqual({ deleted: true });
    await gone(code);
    expect(await codes(game)).toEqual([]);
  });

  it("leaves no old player token to who was deleted and signs in again", async () => {
    const game = await newGame();
    const tokenOf = async ({ secret }: Player) => (await pub(game, "POST", "/player-tokens", {}, secret)).body.token as string;
    const reads = async (token: string) => (await pub(game, "GET", "/progress", undefined, token)).status;
    const ann = await enter(game, "ann");
    const old = await tokenOf(ann);
    expect(await reads(old)).toBe(200);
    expect((await pub(game, "DELETE", "/player", undefined, ann.secret)).body).toEqual({ deleted: true });
    expect(await reads(old)).toBe(401);
    const again = await enter(game, "ann");
    expect(again.player).toBe(ann.player);
    expect(await reads(old)).toBe(401);
    expect(await reads(await tokenOf(again))).toBe(200);
    expect(why(await pub(game, "POST", "/player-tokens", {}, ann.secret))).toEqual([401, "bad_player_secret"]);
  });

  it("opens nothing in another app of the studio", async () => {
    const game = await newGame();
    const other = await newGame({ workspace: game.workspace });
    const { verifier, challenge } = start();
    const guest = await guestOf(game, 7);
    const code = await codeOf(game, await enter(game, "ann"), challenge);
    expect(why(await move(other, { code, verifier }))).toEqual(WRONG);
    expect(why(await move(game, { code, verifier, guest: (await guestOf(other)).secret }))).toEqual([401, "bad_player_secret"]); // The code stays good.
    expect((await move(game, { code, verifier, guest: guest.secret })).status).toBe(200);
  });

  it("has the share of a sign-in a few times an hour, so one player leaves room for the others", async () => {
    const game = await newGame();
    const [ann, bob] = [await enter(game, "ann"), await enter(game, "bob")];
    const { challenge } = start();
    // Scores have used up their part of the day, and none of the part that is kept for a sign-in.
    await inside(game, (store) => store.change(store.now(), () => store.all("UPDATE usage_day SET open_calls = ?", openBy(room(200).strangers * 0.4, store.now()))));
    const ask = (who: Player, last: boolean) => inside(game, (store) => guestCode(store, guestOfSecret(game.app.id, who.secret)!, room(200), store.now(), { back: RETURNS[0]!, challenge, last }));
    expect(await ask(ann, true)).toHaveProperty("code");
    expect(await ask(ann, false)).toMatchObject({ refused: "games_share_used" });
    // Which of them are the last step is counted for each player.
    const said: boolean[] = [];
    const counted = async () => (await env.DB.prepare("SELECT ifnull(sum(value + 0), 0) AS n FROM verification WHERE id LIKE 'ways back %'").first<number>("n"))!;
    const last = async (who: Player) => {
      const before = await counted();
      expect((await pub(game, "POST", "/move-code", { back: RETURNS[0], challenge }, who.secret)).status).toBe(200);
      said.push((await counted()) > before);
    };
    for (let i = 0; i < 7; i++) await last(ann);
    await last(bob);
    expect(said).toEqual([true, true, true, true, true, false, false, true]);
  });

  it("is not kept out when scores have used up the minute of the app", async () => {
    const game = await newGame();
    const [ann, guest] = [await enter(game, "ann"), await guestOf(game)];
    const { challenge } = start();
    vi.spyOn(env.LIMIT_PLAYERS, "limit").mockResolvedValue({ success: false });
    expect((await pub(game, "POST", "/move-code", { back: RETURNS[0], challenge }, ann.secret)).status).toBe(200);
    // A code to type, and anything of a guest, waits with the scores: a stranger can make many guests.
    expect(why(await pub(game, "POST", "/move-code", {}, ann.secret))).toEqual([429, "slow_down"]);
    expect(why(await pub(game, "POST", "/move-code", { back: RETURNS[0], challenge }, guest.secret))).toEqual([429, "slow_down"]);
  });

  it("is not kept out by a flood of junk codes", async () => {
    const game = await newGame();
    const { verifier, challenge } = start();
    const [typed, code] = [await typedOf(game, await enter(game, "bob")), await codeOf(game, await enter(game, "ann"), challenge)];
    const full = vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
    expect(why(await move(game, { code: typed }))).toEqual([429, "slow_down"]);
    expect((await move(game, { code, verifier })).status).toBe(200);
    full.mockRestore();
    const before = await inside(game, (store) => store.today(store.now()));
    for (let i = 0; i < 50; i++) expect((await appObject(env, game.app).guestMove({ code: "A".repeat(26), verifier }, room(1e9))) as object).toEqual({ refused: "wrong_move_code" });
    expect(await inside(game, (store) => store.today(store.now()))).toMatchObject({ open_calls: before.open_calls });
    const visitor = vi.spyOn(env.LIMIT_OPEN, "limit").mockResolvedValue({ success: false });
    expect(why(await move(game, { code, verifier }))).toEqual([429, "slow_down"]);
    expect(visitor).toHaveBeenCalledTimes(1);
  });

  it("stands in no log and in no answer to an agent or a server", async () => {
    const said: string[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...all) => void said.push(all.map(String).join(" ")));
    const game = await newGame();
    const { verifier, challenge } = start();
    const ann = await enter(game, "ann");
    const code = await codeOf(game, ann, challenge);
    const copy = (await server(game, "GET", `/players/${ann.player}`)).text;
    await move(game, { code, verifier: start().verifier });
    await pub(game, "POST", "/move-code", { back: "https://evil.example/x", challenge }, ann.secret);
    for (const text of [copy, said.join("\n"), JSON.stringify(await inside(game, (store) => store.all("SELECT hash FROM move_code")))]) for (const one of [code, verifier, "evil.example"]) expect(text).not.toContain(one);
  });
});

describe("the guest of the device", () => {
  it("goes into the account with the right verifier, and never with a typed code", async () => {
    const game = await newGame();
    const [ann, guest] = [await enter(game, "ann"), await guestOf(game, 70)];
    const typed = await typedOf(game, ann);
    expect(why(await move(game, { code: typed, guest: guest.secret }))).toEqual([400, "bad_request"]);
    const { verifier, challenge } = start();
    const code = await codeOf(game, ann, challenge);
    for (const body of [{ code: typed, verifier, guest: guest.secret }, { code, verifier: start().verifier, guest: guest.secret }]) expect(why(await move(game, body))).toEqual(WRONG);
    expect(await scoreOf(game, guest.player)).toBe(70); // Still there, and still a player.

    const said = await move(game, { code, verifier, guest: guest.secret });
    expect([said.status, Object.keys(said.body).sort(), said.body.player]).toEqual([200, ["expires_at", "player", "secret"], ann.player]);
    expect(await scoreOf(game, ann.player)).toBe(70);
    expect((await server(game, "GET", `/players/${guest.player}`)).status).toBe(404);
    // On both lists, so that a restore brings no second one back.
    const { results } = await env.DB.prepare("SELECT hash FROM deleted_player WHERE app = ?").bind(game.app.id).all<{ hash: string }>();
    expect(results.map(({ hash }) => hash)).toEqual([await inside(game, (store) => store.hash(guest.player))]);
  });

  it("does not go along in an object call without a verifier either", async () => {
    const game = await newGame();
    const [ann, guest] = [await enter(game, "ann"), await guestOf(game, 70)];
    expect(await appObject(env, game.app).guestMove({ code: await typedOf(game, ann), guest: guest.player }, room(1e9))).toMatchObject({ player: ann.player });
    expect(await scoreOf(game, guest.player)).toBe(70);
  });

  it("stays without a word where the account has something, or the developer hid or only keeps the guest, and the same choices go along as after a sign-in", async () => {
    const game = await newGame();
    const answers = new Set<string>();
    const back = async (ann: Player, guest: Player) => {
      const { verifier, challenge } = start();
      const { status, body } = await move(game, { code: await codeOf(game, ann, challenge), verifier, guest: guest.secret });
      answers.add(JSON.stringify([status, Object.keys(body).sort()]));
      expect(body.player).toBe(ann.player);
      return scoreOf(game, guest.player);
    };
    const full = await enter(game, "full", (await guestOf(game, 5)).secret);
    expect(await back(full, await guestOf(game, 70))).toBe(70);
    expect(await scoreOf(game, full.player)).toBe(5);

    const hidden = await guestOf(game, 71);
    expect((await server(game, "PUT", `/players/${hidden.player}/hidden`, { from: "everyone" })).status).toBe(200);
    expect(await back(await enter(game, "a"), hidden)).toBe(71);

    const kept = await guestOf(game, 72);
    expect((await server(game, "PUT", `/players/${kept.player}/restricted`, { on: true })).status).toBe(200);
    expect(await back(await enter(game, "b"), kept)).toBe(72);

    // Hidden by themself: that goes along, with all they have.
    const shy = await guestOf(game, 73);
    expect((await pub(game, "PUT", "/player/hidden", { on: true }, shy.secret)).status).toBe(200);
    const eve = await enter(game, "c");
    expect(await back(eve, shy)).toBe(undefined);
    expect((await pub(game, "GET", "/player/hidden", undefined, eve.secret)).body).toMatchObject({ on: true });

    // One who is gone, and the secret of somebody who signed in before.
    const left = await guestOf(game, 74);
    expect((await pub(game, "DELETE", "/player", undefined, left.secret)).status).toBe(200);
    await back(await enter(game, "d"), left);
    await back(await enter(game, "e"), full);
    expect(await scoreOf(game, full.player)).toBe(5);
    expect(answers.size).toBe(1);
  });

  it("brings their saves and their name", async () => {
    const game = await newGame();
    const guest = await guestOf(game, 3);
    expect((await pub(game, "PUT", "/player/name", { name: "Quillon" }, guest.secret)).status).toBe(200);
    expect((await pub(game, "PUT", "/saves/main", { base: 0, data: "level 4" }, guest.secret)).status).toBe(200);
    const ann = await enter(game, "ann");
    const { verifier, challenge } = start();
    expect((await move(game, { code: await codeOf(game, ann, challenge), verifier, guest: guest.secret })).status).toBe(200);
    expect((await pub(game, "GET", "/player/name", undefined, ann.secret)).body.name).toBe("Quillon");
    expect((await pub(game, "GET", "/saves/main", undefined, ann.secret)).body.data).toBe("level 4");
  });

  it("goes into no other guest", async () => {
    const game = await newGame();
    const [one, two] = [await guestOf(game), await guestOf(game, 9)];
    const { verifier, challenge } = start();
    expect((await move(game, { code: await codeOf(game, one, challenge), verifier, guest: two.secret })).body.player).toBe(one.player);
    expect(await scoreOf(game, two.player)).toBe(9);
    // Their own code gives them back, whole.
    expect((await move(game, { code: await codeOf(game, two, challenge), verifier, guest: two.secret })).body.player).toBe(two.player);
    expect(await scoreOf(game, two.player)).toBe(9);
  });
});

describe("the code of the guide", () => {
  const js = [...guide("sign_in", SITE).matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code!);
  const [base, ofGame, ofPage] = [js[0]!, js.find((code) => code.includes("comeBack"))!, js.find((code) => code.includes("wayBack"))!];
  const fetcher = async (url: string, init: RequestInit) => {
    const { pathname } = new URL(url);
    const said = await send(pathname, init.method!, JSON.parse(init.body as string), new Headers(init.headers).get("Authorization")?.slice(7));
    return { json: async () => said.body };
  };
  const run = (game: Game, code: string, out: string, more: Record<string, unknown>) => new Function(...Object.keys(more), "fetch", `${base.replace("PUBLIC_KEY", game.key)}\n${code}\nreturn { ${out}, enter, newNonce, set: (it) => (state = it), get: () => state };`)(...Object.values(more), fetcher);

  it("takes a player from the page back into the game, with the guest, and drops what is not its own", async () => {
    const game = await newGame();
    const guest = await guestOf(game, 12);
    const kept = new Map<string, string>();
    const sessionStorage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };
    const location = { href: "" };
    const device = run(game, ofGame, "openPage, comeBack", { sessionStorage, location });
    device.set(guest);
    expect(await device.comeBack("https://game.example/signed-in?code=AAAAAAAA&state=x")).toBe(null); // It never asked.
    await device.openPage();
    const page = run(game, ofPage, "asked, wayBack", { location: new URL(location.href) });
    await page.enter("google", await page.newNonce("google"), "test:ann");
    expect(await page.wayBack({ ...page.asked, back: "javascript:alert(1)" })).toBe(null);
    const back = (await page.wayBack(page.asked)) as string;
    expect(back).toMatch(/^https:\/\/game\.example\/signed-in\?code=[A-Z2-9]{26}&state=[\w-]{43}$/);

    // A stranger's link: another state, or none.
    expect(await device.comeBack(back.replace(/state=.*/, "state=other"))).toBe(null);
    expect(await device.comeBack(back.replace(/&state=.*/, ""))).toBe(null);
    const said = await device.comeBack(back);
    expect(said).toMatchObject({ player: page.get().player, secret: expect.stringMatching(/^sr_ps_/) });
    expect(device.get()).toEqual({ player: said.player, secret: said.secret, guest: guest.secret });
    expect(await scoreOf(game, said.player)).toBe(12);
    expect(kept.size).toBe(0);
  });

  it("goes on without a guest who is gone", async () => {
    const game = await newGame();
    const kept = { value: null as string | null };
    const location = { href: "" };
    const device = run(game, ofGame, "openPage, comeBack", { sessionStorage: { getItem: () => kept.value, setItem: (_: string, value: string) => (kept.value = value), removeItem: () => (kept.value = null) }, location });
    device.set({ player: "open-x", secret: "sr_ps_wrong" });
    await device.openPage();
    const page = run(game, ofPage, "asked, wayBack", { location: new URL(location.href) });
    await page.enter("google", await page.newNonce("google"), "test:ann");
    expect(await device.comeBack(await page.wayBack(page.asked))).toMatchObject({ player: page.get().player });
  });

  it("works with every kind of address", () => {
    for (const back of [...RETURNS, "http://127.0.0.1:5000/signed-in"]) {
      const to = new URL(back);
      to.searchParams.set("code", "A");
      expect(to.href).toBe(`${back}${back.includes("?") ? "&" : "?"}code=A`);
    }
  });
});

describe("the attacks of section 15 of the design", () => {
  it("7: another program that catches the address gets nothing, and the game still gets in", async () => {
    const game = await newGame();
    const { verifier, challenge } = start();
    const code = await codeOf(game, await enter(game, "ann"), challenge, "com.example.game:/signed-in");
    // It has the code, and it knows the challenge from the address of the page.
    for (const body of [{ code }, { code, verifier: challenge }, { code, verifier: start().verifier }, { code: code.slice(0, 8) }]) expect(why(await move(game, body))).toEqual(WRONG);
    expect(why(await server(game, "POST", "/move-code", { code }))).toEqual(WRONG);
    expect((await move(game, { code, verifier })).status).toBe(200);
  });

  it("8: a stranger's own code opens nothing in a game that waits for its sign-in, and takes no guest", async () => {
    const game = await newGame();
    const [mallory, victim] = [await enter(game, "mallory"), await guestOf(game, 88)];
    const [theirs, waits] = [start(), start()];
    const sent = await codeOf(game, mallory, theirs.challenge);
    const typed = await typedOf(game, mallory);
    // The game sends what came in with its own verifier. A game that does not wait has none.
    for (const code of [sent, typed]) expect(why(await move(game, { code, verifier: waits.verifier, guest: victim.secret }))).toEqual(WRONG);
    expect(why(await move(game, { code: sent }))).toEqual(WRONG);
    expect(why(await move(game, { code: typed, guest: victim.secret }))).toEqual([400, "bad_request"]);
    expect(await scoreOf(game, victim.player)).toBe(88);
    expect(await scoreOf(game, mallory.player)).toBe(undefined);
  });

  it("9: an app that claims the scheme of the game gets what the player agreed to, and nothing of the sign-in of the real game", async () => {
    const game = await newGame();
    const [ann, guest] = [await enter(game, "ann"), await guestOf(game, 40)];
    const [real, bad] = [start(), start()];
    const scheme = "com.example.game:/signed-in";
    // It starts a sign-in of its own, and the player signs in: this one works, which is why the docs prefer an https address.
    const got = (await move(game, { code: await codeOf(game, ann, bad.challenge, scheme), verifier: bad.verifier })).body as Player;
    expect(got.player).toBe(ann.player);
    expect(await scoreOf(game, guest.player)).toBe(40); // It holds no secret of the guest.
    // The code of the real game is worth nothing to it, and it cannot have one sent to an address of its own.
    const code = await codeOf(game, ann, real.challenge, scheme);
    expect(why(await move(game, { code, verifier: bad.verifier }))).toEqual(WRONG);
    expect(why(await pub(game, "POST", "/move-code", { back: "com.bad.app:/signed-in", challenge: bad.challenge }, ann.secret))).toEqual([409, "wrong_return"]);
    // And the developer ends what it has.
    await server(game, "POST", `/players/${ann.player}/end-secrets`, {});
    expect(why(await pub(game, "GET", "/player/name", undefined, got.secret))).toEqual([401, "bad_player_secret"]);
  });
});

describe("the first name after a deletion", () => {
  const name = (game: Game, { secret }: Player, text = "Quillon") => pub(game, "PUT", "/player/name", { name: text }, secret);
  const leave = async (game: Game, { secret }: Player) => expect((await pub(game, "DELETE", "/player", undefined, secret)).body).toEqual({ deleted: true });

  it("waits 7 days from the deletion, and the answers say until when", async () => {
    const game = await newGame();
    const first = await enter(game, "ann");
    expect((await name(game, first)).status).toBe(200); // Nobody waits at a first sign-in.
    const day = Date.now();
    vi.setSystemTime(day);
    await leave(game, first);
    vi.setSystemTime(day + 2 * DAY);
    const again = await enter(game, "ann");
    expect(again.player).toBe(first.player);
    const said = await name(game, again);
    const until = new Date(day + 7 * DAY).toISOString();
    expect([said.status, said.body.error, said.body.next_change_at, said.headers.get("Retry-After")]).toEqual([429, "name_too_soon", until, String(5 * 86_400)]);
    expect((await pub(game, "GET", "/player/name", undefined, again.secret)).body).toMatchObject({ name: null, can_change: false, next_change_at: until });
    // The developer's server can still give one, and to take a name away needs no wait.
    expect((await pub(game, "PUT", "/player/name", { name: null }, again.secret)).status).toBe(200);
    vi.setSystemTime(day + 7 * DAY);
    expect((await name(game, again)).body).toMatchObject({ result: "set", name: "Quillon" });
    expect((await name(game, again, "Quillbert")).status).toBe(200); // The first correction is free, as for everybody.
  });

  it("waits in the game of the deletion only, and for no guest who signs in for the first time", async () => {
    const game = await newGame();
    const other = await newGame({ workspace: game.workspace });
    const [here, there] = [await enter(game, "ann"), await enter(other, "ann")];
    expect(there.player).toBe(here.player); // The same person in both games.
    await leave(game, here);
    expect((await name(other, there)).status).toBe(200);
    expect(why(await name(game, await enter(game, "ann")))).toEqual([429, "name_too_soon"]);

    const guest = await guestOf(game, 5);
    const bea = await enter(game, "bea", guest.secret);
    expect(await scoreOf(game, bea.player)).toBe(5); // The id of the guest is on the deleted list now, and that is no deletion of an account.
    expect((await name(game, bea, "Wrenna")).status).toBe(200);
  });

  it("counts from the deletion also when the restored lists are read again", async () => {
    const game = await newGame();
    const ann = await enter(game, "ann");
    await leave(game, ann);
    const [line] = await inside(game, (store) => store.all<{ received: number }>("SELECT received FROM deleted WHERE hash = ?", store.hash(ann.player)));
    await enter(game, "ann");
    expect(await inside(game, (store) => store.all<{ received: number }>("SELECT received FROM deleted WHERE hash = ?", store.hash(ann.player)))).toEqual([{ received: line!.received }]);
  });
});

describe("a report of a name from a game", () => {
  const report = (game: Game, body: unknown, more?: Record<string, string>) => pub(game, "POST", "/names/report", body, undefined, more);
  const named = async (game: Game, player: string, name: string) => {
    expect((await server(game, "PUT", `/players/${player}`, { name, occurred_at: new Date().toISOString() })).status).toBe(200);
    await server(game, "POST", "/events", { player, occurred_at: new Date().toISOString(), scores: [{ board: "best", score: 5 }] });
    return inside(game, (store) => store.all<{ handle: string }>("SELECT handle FROM player WHERE external_id = ?", player)[0]!.handle);
  };
  const marked = async (game: Game) => (await appObject(env, game.app).reportedNames()).list.map(({ player }) => player);
  const list = async (game: Game) => (await pub(game, "GET", "/boards/best/top")).body.list as { name?: string }[];

  it("marks the name for the developer, hides nothing, and answers the same for every name", async () => {
    const game = await newGame({ setup: { names: { from: "server" } } });
    const handle = await named(game, "p1", "Quillon");
    const answers = [];
    for (const body of [{ handle, name: "Quillon" }, { handle, name: "Quillon" }, { handle, name: "Other" }, { handle: "nobody", name: "Quillon" }]) answers.push(await report(game, body));
    expect(new Set(answers.map(({ status, text, headers }) => JSON.stringify([status, text, [...headers].sort()])))).toHaveProperty("size", 1);
    expect(answers[0]).toMatchObject({ status: 204, text: "" });
    expect(await marked(game)).toEqual(["p1"]);
    for (let i = 0; i < 20; i++) await report(game, { handle, name: "Quillon" });
    expect((await list(game))[0]).toMatchObject({ name: "Quillon" });
    expect(await inside(game, (store) => store.all("SELECT 1 FROM name_check").length)).toBe(0);

    // After the developer kept it, no report brings it back.
    await appObject(env, game.app).decideName("p1", "keep", room(1e9), "Quillon");
    expect((await report(game, { handle, name: "Quillon" })).status).toBe(204);
    expect(await marked(game)).toEqual([]);
  });

  it("costs the players nothing when it marks nothing", async () => {
    const game = await newGame({ setup: { names: { from: "server" } } });
    const handle = await named(game, "p1", "Quillon");
    const used = () => inside(game, (store) => store.today(store.now()).open_social);
    const before = await used();
    for (let i = 0; i < 30; i++) await report(game, { handle, name: `Made up ${i}` });
    expect(await used()).toBe(before);
    await report(game, { handle, name: "Quillon" });
    expect(await used()).toBeGreaterThan(before);
  });

  it("has a count for each visitor, a strict body, and stops with the writes of strangers", async () => {
    const game = await newGame({ setup: { names: { from: "server" } } });
    const other = await newGame();
    const handle = await named(game, "p1", "Quillon");
    const good = { handle, name: "Quillon" };
    for (const body of [{}, { handle }, { ...good, player: "p1" }, { handle, name: "x".repeat(65) }]) expect(why(await report(game, body))).toEqual([400, "bad_request"]);
    expect(why(await report(game, good, { Origin: "https://evil.example" }))).toEqual([403, "origin_not_allowed"]);
    expect((await report(other, good)).status).toBe(204); // Another app knows nobody with this handle.
    const limit = countingLimit("LIMIT_OPEN", 1);
    expect((await report(other, good, { "CF-Connecting-IP": "2001:db8:1:2::3" })).status).toBe(204);
    expect(why(await report(other, good, { "CF-Connecting-IP": "2001:db8:1:9::4" }))).toEqual([429, "slow_down"]); // A whole IPv6 site is one.
    limit.mockRestore();
    await limitRows(game.app.id, 0);
    expect(why(await report(game, good))).toEqual([429, "over_budget"]);
    expect(await marked(game)).toEqual([]);
  });
});
