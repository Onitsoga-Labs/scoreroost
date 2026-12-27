import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppObject, appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { exportPart, restorePart } from "../worker/app-object/export";
import type { Store } from "../worker/app-object/store";
import { type App, createApp, createTestApp } from "../worker/apps";
import { restoreApp } from "../worker/backup";
import { guide } from "../worker/guide";
import { MOST_JOINS, MOST_SIGN_INS } from "../worker/numbers";
import { addPublicKey } from "../worker/public-keys";
import { restoreRules } from "../worker/restore-rules";
import { SITE, madeStudio, secretFor, worker } from "./agent";
import { authenticator } from "./authenticator";
import { appNow, limitRows, room } from "./room";

/* One account across sign-ins. Each app here is a test app, which takes a made-up token of every provider: test/player-sign-in.test.ts has the real checks. */

type Provider = "google" | "apple" | "game_center" | "play_games" | "steam";
type Game = { app: App; key: string; secret: string; workspace: string };
const DAY = 86_400_000;
let logged: string[] = [];
beforeEach(() => {
  logged = [];
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No address is asked."));
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...said) => void logged.push(said.map(String).join(" ")));
});
afterEach(() => vi.restoreAllMocks());

let n = 0;
const actorOf = (workspace: string) => ({ user: `owner of ${workspace}`, workspace, role: "owner" as const });
async function testApp(workspace: string): Promise<Game> {
  const live = (await createApp(env.DB, actorOf(workspace), `Game ${++n}`)) as App;
  const app = (await createTestApp(env, actorOf(workspace), live)) as App;
  const { key } = (await addPublicKey(env.DB, actorOf(workspace), app, { name: "game", origins: [] })) as { key: string };
  const game = { app, key, secret: await secretFor(actorOf(workspace), app), workspace };
  const setup = {
    boards: [{ key: "best", title: "Best", mode: "best", public: true }, { key: "total", title: "Total", mode: "total" }],
    currencies: [{ key: "coins", title: "Coins" }],
    streaks: [{ key: "days", title: "Days", on: "go" }],
    goals: [{ key: "ten", title: "Ten", steps: [{ on: "go", count: 10 }] }],
    counters: [{ key: "gems", title: "Gems" }],
    saves: { from: "game" },
    names: { from: "everyone" },
    friends: "open",
  };
  expect((await server(game, "POST", "/setup", setup)).body).toMatchObject({ saved: true });
  return game;
}
const newGame = async () => {
  const workspace = `sign-ins-${++n}`;
  await madeStudio(workspace);
  return testApp(workspace);
};

const said = async (res: Response) => ({ status: res.status, body: (await res.json()) as any, headers: res.headers });
let calls = 0;
const send = async (url: string, method: string, body: unknown, bearer?: string) =>
  said(await worker(`${SITE}/v1${url}`, { method, headers: { "Content-Type": "application/json", "Idempotency-Key": `key-${++calls}`, "CF-Connecting-IP": `10.${8 + (calls >> 16)}.${(calls >> 8) & 255}.${calls & 255}`, ...(bearer && { Authorization: `Bearer ${bearer}` }) }, body: body === undefined ? undefined : JSON.stringify(body) }));
const pub = ({ key }: Game, method: string, path: string, body?: unknown, bearer?: string) => send(`/public/${key}${path}`, method, body, bearer);
const server = ({ secret }: Game, method: string, path: string, body?: unknown) => send(path, method, body, secret);
const why = ({ status, body }: { status: number; body: any }) => [status, body.error];
const inside = <T>({ app }: Game, run: (store: Store) => T) => runInDurableObject(appObject(env, app), ({ store }) => run(store));
const rows = (game: Game) => inside(game, (store) => store.all<{ id: string; player: number; provider: string; added: number }>("SELECT * FROM joined_sign_in ORDER BY added"));
const players = (game: Game) => inside(game, (store) => store.all<{ id: string }>("SELECT external_id AS id FROM player ORDER BY number").map(({ id }) => id));

/** `who` is a person at a provider, such as `apple:ann`. */
const proof = async (game: Game, who: string) => {
  const [provider, name] = who.split(":") as [Provider, string];
  return { provider, nonce: (await pub(game, "POST", "/sign-in/start", { provider })).body.nonce as string, token: `test:${name}` };
};
type Player = { player: string; secret: string; sign_ins?: { id: string; provider: string; added_at: string }[] };
const enter = async (game: Game, who: string) => (await pub(game, "POST", "/sign-in", await proof(game, who))).body as Player;
const codeOf = async (game: Game, who: string) => (await pub(game, "POST", "/sign-in/link-code", await proof(game, who))).body.code as string;
const link = async (game: Game, who: string, code: string, keep?: "account" | "this") => pub(game, "POST", "/sign-in/link", { ...(await proof(game, who)), code, ...(keep && { keep }) });
/** The second one joins the account of the first. */
const join = async (game: Game, account: string, other: string, keep?: "account" | "this") => link(game, other, await codeOf(game, account), keep);
const unlink = async (game: Game, who: string, remove: string) => pub(game, "POST", "/sign-in/unlink", { ...(await proof(game, who)), remove });
const serverJoin = async (game: Game, id: string, who: string, more: object = {}) => server(game, "POST", `/players/${id}/sign-ins`, { ...(await proof(game, who)), ...more });
const scored = async (game: Game, player: string, board: string, score: number) => expect((await server(game, "POST", "/events", { player, occurred_at: new Date().toISOString(), scores: [{ board, score }] })).body.scores[0].result).toBe("counted");
const scoreOf = (game: Game, player: string, board: string) => inside(game, (store) => store.all<{ score: number }>("SELECT e.score FROM entry e JOIN player p ON p.number = e.player JOIN board b ON b.id = e.board WHERE p.external_id = ? AND b.key = ?", player, board).map(({ score }) => score));
const opens = async (game: Game, secret: string) => (await pub(game, "GET", "/player/hidden", undefined, secret)).status;

describe("a join", () => {
  it("makes two sign-ins one account, and says so to the player with the provider only", async () => {
    const game = await newGame();
    const ann = await enter(game, "google:ann");
    expect(ann).not.toHaveProperty("sign_ins");
    expect(await rows(game)).toEqual([]);
    const code = await pub(game, "POST", "/sign-in/link-code", await proof(game, "google:ann"));
    expect(code.body).toEqual({ player: ann.player, code: expect.stringMatching(/^[A-HJ-NP-Z2-9]{10}$/), expires_at: expect.any(String) });
    expect(Math.abs(Date.parse(code.body.expires_at) - Date.now() - 600_000)).toBeLessThan(20_000);
    expect(code.headers.get("Cache-Control")).toBe("no-store");

    const { status, body, headers } = await link(game, "apple:ann", `${code.body.code.slice(0, 5)}-${code.body.code.slice(5).toLowerCase()}`);
    expect(status).toBe(200);
    expect(headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ player: ann.player, secret: expect.stringMatching(/^sr_ps_/), expires_at: expect.any(String), merged: false, sign_ins: [{ id: ann.player, provider: "google", added_at: expect.any(String) }, { id: expect.stringMatching(/^pl_[\w-]{32}$/), provider: "apple", added_at: expect.any(String) }] });
    // The first one has a row now too, and no second player was made.
    expect((await rows(game)).map(({ provider }) => provider)).toEqual(["google", "apple"]);
    expect(await players(game)).toEqual([ann.player]);
    for (const who of ["google:ann", "apple:ann"]) expect(await enter(game, who)).toMatchObject({ player: ann.player, sign_ins: [{ provider: "google" }, { provider: "apple" }] });
    // The devices of before go on, because nothing was taken away.
    expect(await opens(game, ann.secret)).toBe(200);

    const { token } = (await pub(game, "POST", "/player-tokens", {}, ann.secret)).body;
    const told = [{ provider: "google", added_at: expect.any(String) }, { provider: "apple", added_at: expect.any(String), new: true }];
    for (const [path, bearer] of [["/progress", token], ["/player/hidden", ann.secret]]) {
      const { body } = await pub(game, "GET", path, undefined, bearer);
      expect(body.sign_ins).toEqual(told);
    }
    // After 30 days it is new no more.
    expect((await server(game, "POST", "/clock", { forward_minutes: 31 * 24 * 60 })).status).toBe(200);
    expect((await pub(game, "GET", "/player/hidden", undefined, ann.secret)).body.sign_ins[1]).not.toHaveProperty("new");
    expect((await server(game, "GET", `/players/${ann.player}`)).body).toMatchObject({ signed_in_with: "google", sign_ins: body.sign_ins });
  });

  it("takes no secret, no player token, no move code and no other text for a sign-in or a code", async () => {
    const game = await newGame();
    const { secret } = await enter(game, "google:ann");
    const { token } = (await pub(game, "POST", "/player-tokens", {}, secret)).body;
    const move = (await pub(game, "POST", "/move-code", {}, secret)).body.code as string;
    const sent = await proof(game, "google:ann");
    for (const text of [secret, token, move]) {
      expect((await pub(game, "POST", "/sign-in/link-code", { ...sent, token: text }, secret)).status).toBe(400);
      expect((await pub(game, "POST", "/sign-in/unlink", { ...sent, token: text, remove: `pl_${"x".repeat(32)}` }, secret)).status).toBe(400);
      expect([400, 404]).toContain((await link(game, "apple:ann", text)).status);
    }
    for (const path of ["/sign-in/link-code", "/sign-in/link", "/sign-in/unlink"]) expect((await pub(game, "POST", path, {}, secret)).status).toBe(400);
    // A move code is 8 characters, so the object is asked with the text itself. A code to join moves nobody either.
    const ask = (text: string) => appObject(env, game.app).link({ id: `pl_${"b".repeat(32)}`, provider: "apple", nonce: `n-${text}`, ends: Date.now() + 1000 }, text, undefined, room(1e6));
    expect(await ask(move)).toMatchObject({ refused: "wrong_link_code" });
    const code = await codeOf(game, "google:ann");
    expect(why(await pub(game, "POST", "/moves", { code: code.slice(0, 8) }))).toEqual([404, "wrong_move_code"]);
    expect(await appObject(env, game.app).useMoveCode(code, room(1e6))).toMatchObject({ refused: "wrong_move_code" });
    expect((await link(game, "apple:ann", code)).status).toBe(200);
  });

  it("takes a code once, for 10 minutes, only the newest, and only in its own app", async () => {
    const game = await newGame();
    const other = await testApp(game.workspace);
    for (const one of [game, other]) await enter(one, "google:ann");
    const [first, second] = [await codeOf(game, "google:ann"), await codeOf(game, "google:ann")];
    const wrong = [404, "wrong_link_code"];
    expect(why(await link(game, "apple:ann", first))).toEqual(wrong);
    expect(why(await link(other, "apple:ann", second))).toEqual(wrong);
    expect((await link(game, "apple:ann", second)).status).toBe(200);
    expect(why(await link(game, "steam:ann", second))).toEqual(wrong);
    const late = await codeOf(game, "google:ann");
    expect((await server(game, "POST", "/clock", { forward_minutes: 11 })).status).toBe(200);
    expect(why(await link(game, "steam:ann", late))).toEqual(wrong);
    // Nobody was made on the way.
    expect(await players(game)).toHaveLength(1);
  });

  it("takes each nonce once, over all of its calls, also after a wrong code", async () => {
    const game = await newGame();
    const ann = await enter(game, "google:ann");
    const used = [401, "wrong_nonce"];
    const first = await proof(game, "google:ann");
    const { code } = (await pub(game, "POST", "/sign-in/link-code", first)).body;
    for (const [path, more] of [["", {}], ["/link-code", {}], ["/link", { code }], ["/unlink", { remove: ann.player }]] as const) expect((await pub(game, "POST", `/sign-in${path}`, { ...first, ...more })).body.error).toBe("wrong_nonce");
    const guess = await proof(game, "apple:ann");
    expect((await pub(game, "POST", "/sign-in/link", { ...guess, code: "AAAAAAAAAA" })).body.error).toBe("wrong_link_code");
    const again = await pub(game, "POST", "/sign-in/link", { ...guess, code });
    expect(again.body.error).toBe(used[1]);
    expect((await server(game, "POST", `/players/${ann.player}/sign-ins`, guess)).body.error).toBe("wrong_nonce");
  });

  it("joins once when two devices send the same code at the same time", async () => {
    const game = await newGame();
    await enter(game, "google:ann");
    const code = await codeOf(game, "google:ann");
    const both = await Promise.all([link(game, "apple:ann", code), link(game, "steam:ann", code)]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 404]);
    expect(await rows(game)).toHaveLength(2);
  });

  it("makes no player for somebody who asks for a code and has none", async () => {
    const game = await newGame();
    expect(why(await pub(game, "POST", "/sign-in/link-code", await proof(game, "google:new")))).toEqual([404, "no_player"]);
    expect(await players(game)).toEqual([]);
  });

  it("never opens the player of another app or studio", async () => {
    const [game, stranger] = [await newGame(), await newGame()];
    const ann = await enter(game, "google:ann");
    const code = await codeOf(game, "google:ann");
    expect((await link(stranger, "apple:eve", code)).body.error).toBe("wrong_link_code");
    expect((await serverJoin(stranger, ann.player, "apple:eve")).body.error).toBe("no_player");
    expect((await server(stranger, "DELETE", `/players/${ann.player}/sign-ins/${ann.player}`)).body.error).toBe("no_player");
    // A proof for one app is none in another.
    expect((await pub(stranger, "POST", "/sign-in/link-code", await proof(game, "google:ann"))).body.error).toBe("wrong_nonce");
  });
});

describe("progress on both sides", () => {
  it("asks which one stays, never adds two totals, and keeps the code for the answer", async () => {
    for (const [keep, total] of [["account", 100], ["this", 7]] as const) {
      const game = await newGame();
      const [ann, other] = [await enter(game, "google:ann"), await enter(game, "apple:ann")];
      for (const [{ player }, score] of [[ann, 100], [other, 7]] as const) await scored(game, player, "total", score), await scored(game, player, "best", score);
      const code = await codeOf(game, "google:ann");
      const asked = await link(game, "apple:ann", code);
      expect(asked.status).toBe(409);
      const side = { label: expect.any(String), last_day: new Date().toISOString().slice(0, 10) };
      expect(asked.body).toMatchObject({ error: "both_have_progress", account: side, this: side });
      expect(asked.body.account.label).not.toBe(asked.body.this.label);
      expect(JSON.stringify(asked.body)).not.toMatch(/pl_/);
      expect(await players(game)).toHaveLength(2);
      expect((await link(game, "apple:ann", code, keep)).body).toMatchObject({ player: ann.player, merged: true });
      expect([await scoreOf(game, ann.player, "total"), await scoreOf(game, ann.player, "best")]).toEqual([[total], [100]]);
      expect(await players(game)).toEqual([ann.player]);
      expect(await opens(game, other.secret)).toBe(401);
      expect((await enter(game, "apple:ann")).player).toBe(ann.player);
    }
  });

  it("asks too when only the second one has some, and takes the choice", async () => {
    const game = await newGame();
    const [ann, other] = [await enter(game, "google:ann"), await enter(game, "apple:ann")];
    await scored(game, other.player, "total", 7);
    const code = await codeOf(game, "google:ann");
    expect((await link(game, "apple:ann", code)).body.error).toBe("both_have_progress");
    expect((await link(game, "apple:ann", code, "account")).body.merged).toBe(true);
    expect(await scoreOf(game, ann.player, "total")).toEqual([7]);
  });

  it("goes at once when the second one has nothing, and takes no \"add\"", async () => {
    const game = await newGame();
    await scored(game, (await enter(game, "google:ann")).player, "total", 5);
    await enter(game, "apple:ann");
    const code = await codeOf(game, "google:ann");
    expect((await pub(game, "POST", "/sign-in/link", { ...(await proof(game, "apple:ann")), code, add: true })).body.error).toBe("bad_request");
    expect((await link(game, "apple:ann", code)).body.merged).toBe(false);
    expect(await inside(game, (store) => store.all("SELECT joins FROM player"))).toEqual([{ joins: 0 }]);
  });

  it(`comes in ${MOST_JOINS} times for one account, however often a sign-in is taken away and joined again`, async () => {
    const game = await newGame();
    const ann = await enter(game, "google:ann");
    const again = async () => {
      await scored(game, (await enter(game, "apple:ann")).player, "total", 5);
      return join(game, "google:ann", "apple:ann", "this");
    };
    for (let i = 0; i < MOST_JOINS; i++) {
      const { body } = await again();
      expect(body.merged).toBe(true);
      expect((await unlink(game, "google:ann", body.sign_ins[1].id)).status).toBe(200);
    }
    expect(why(await again())).toEqual([409, "joined_too_often"]);
    // The number goes along in a merge, so a chain of accounts is no way around it.
    expect(why(await join(game, "apple:ann", "google:ann", "this"))).toEqual([409, "joined_too_often"]);
    // One without progress still joins, and so does what the server says.
    expect((await join(game, "google:ann", "steam:ann")).status).toBe(200);
    expect((await serverJoin(game, ann.player, "apple:ann", { add: true })).body.merged).toBe(true);
  });

  it(`counts a gift that nobody took, so nobody collects more than ${MOST_JOINS} of them`, async () => {
    const game = await newGame();
    expect((await server(game, "POST", "/setup", { messages: {} })).body).toMatchObject({ saved: true });
    const ann = await enter(game, "google:ann");
    const inbox = async () => (await pub(game, "GET", "/messages", undefined, (await enter(game, "google:ann")).secret)).body.messages as { id: number; taken: boolean }[];
    const welcomed = async () => {
      const { player } = await enter(game, "apple:ann");
      expect((await server(game, "POST", "/messages", { players: [player], message: { title: "Welcome", text: "For you.", gift: [{ currency: "coins", amount: 100 }] } })).body.sent).toBe(1);
    };
    await welcomed();
    expect(why(await join(game, "google:ann", "apple:ann"))).toEqual([409, "both_have_progress"]);
    // The account stands, so the gift of the other one goes.
    let { body } = await join(game, "google:ann", "apple:ann", "account");
    expect([body.merged, await inbox()]).toEqual([true, []]);
    for (let i = 1; i < MOST_JOINS; i++) {
      expect((await unlink(game, "google:ann", body.sign_ins[1].id)).status).toBe(200);
      await welcomed();
      ({ body } = await join(game, "google:ann", "apple:ann", "this"));
      expect(body.merged).toBe(true);
    }
    expect((await unlink(game, "google:ann", body.sign_ins[1].id)).status).toBe(200);
    await welcomed();
    expect(why(await join(game, "google:ann", "apple:ann", "this"))).toEqual([409, "joined_too_often"]);
    // What "this" let in is one gift: each new one took the place of the one before.
    expect(await inbox()).toMatchObject([{ taken: false }]);
    expect(await scoreOf(game, ann.player, "total")).toEqual([]);
  });

  it("brings the gift of a guest into a new account", async () => {
    const game = await newGame();
    const setup = { messages: {}, boards: [{ key: "arcade", title: "Arcade", mode: "best", public: true, unchecked: true, most: 100, run_code: true, least_seconds: 1 }] };
    expect((await server(game, "POST", "/setup", setup)).body).toMatchObject({ saved: true });
    const guest = (await pub(game, "POST", "/players", {})).body as Player;
    expect((await server(game, "POST", "/messages", { players: [guest.player], message: { title: "Hi", text: "For you.", gift: [{ currency: "coins", amount: 25 }] } })).body.sent).toBe(1);
    const ann = (await pub(game, "POST", "/sign-in", { ...(await proof(game, "google:ann")), guest: guest.secret })).body as Player;
    expect((await pub(game, "GET", "/messages", undefined, ann.secret)).body.messages).toMatchObject([{ title: "Hi", taken: false }]);
    expect(await players(game)).toEqual([ann.player]);
  });

  it("moves what a merge moves: streaks, points, goals, counters, saves, friends, blocks, names and messages", async () => {
    const game = await newGame();
    const [ann, other, bob, eve] = [await enter(game, "google:ann"), await enter(game, "apple:ann"), await enter(game, "google:bob"), await enter(game, "google:eve")];
    const event = { player: other.player, occurred_at: new Date().toISOString(), actions: [{ name: "go", amount: 4 }] };
    expect((await server(game, "POST", "/events", event)).status).toBe(200);
    for (const [path, body] of [["points", { currency: "coins", amount: 30, reason: "gift" }], ["counters", { counter: "gems", add: 6 }]] as const) expect([path, (await server(game, "POST", `/players/${other.player}/${path}`, body)).status]).toEqual([path, 200]);
    expect((await pub(game, "PUT", "/saves/main", { base: 0, data: "level 3" }, other.secret)).status).toBe(200);
    expect((await pub(game, "PUT", "/player/name", { name: "Finchly" }, other.secret)).status).toBe(200);
    // The two are friends of each other, bob is one of the second, and the second blocked eve.
    for (const [id, to, as] of [[other, bob, "friend"], [ann, other, "friend"], [other, eve, "block"]] as const) expect((await server(game, "PUT", `/players/${id.player}/friends/${to.player}`, { as, ...(as === "friend" && { agreed: true }) })).status).toBe(200);
    expect((await join(game, "google:ann", "apple:ann", "account")).body.merged).toBe(true);
    const copy = (await server(game, "GET", `/players/${ann.player}`)).body;
    expect(copy).toMatchObject({ name: "Finchly" });
    const progress = (await server(game, "GET", `/players/${ann.player}/progress`)).body;
    expect(progress).toMatchObject({ streaks: [{ streak: "days", run: 1 }], currencies: [{ balance: 30 }], goals: [{ goal: "ten", steps: [{ count: 4 }] }], counters: [{ counter: "gems", value: 6 }] });
    expect((await pub(game, "GET", "/saves/main", undefined, ann.secret)).body.data).toBe("level 3");
    // Nobody is their own friend, and nothing points at the one who is gone.
    const bonds = await inside(game, (store) => store.all<{ one: string; other: string; kind: string }>("SELECT a.external_id AS one, b.external_id AS other, kind FROM bond LEFT JOIN player a ON a.number = bond.player LEFT JOIN player b ON b.number = bond.other ORDER BY kind, one = ? DESC", ann.player));
    expect(bonds).toEqual([{ one: ann.player, other: eve.player, kind: "block" }, { one: ann.player, other: bob.player, kind: "friend" }, { one: bob.player, other: ann.player, kind: "friend" }]);
  });

  it("keeps the stricter mark of the two, and never joins a player who is only kept", async () => {
    const game = await newGame();
    const [ann, other] = [await enter(game, "google:ann"), await enter(game, "apple:ann")];
    await scored(game, other.player, "best", 3);
    expect((await server(game, "PUT", `/players/${other.player}/hidden`, { from: "public" })).status).toBe(200);
    expect((await pub(game, "PUT", "/player/hidden", { on: true }, other.secret)).status).toBe(200);
    for (const one of [ann, other]) {
      const code = await codeOf(game, "google:ann");
      expect((await server(game, "PUT", `/players/${one.player}/restricted`, { on: true })).status).toBe(200);
      expect(why(await link(game, "apple:ann", code, "account"))).toEqual([409, "player_restricted"]);
      expect((await serverJoin(game, ann.player, "apple:ann", { keep: "player" })).body.error).toBe("player_restricted");
      expect((await server(game, "PUT", `/players/${one.player}/restricted`, { on: false })).status).toBe(200);
    }
    expect((await join(game, "google:ann", "apple:ann", "account")).status).toBe(200);
    expect(await inside(game, (store) => store.all("SELECT hidden_dev > 0 AS dev, hidden_self AS self FROM player"))).toEqual([{ dev: 1, self: 1 }]);
    // Taking away stays open for a player who is only kept.
    await server(game, "PUT", `/players/${ann.player}/restricted`, { on: true });
    expect((await unlink(game, "google:ann", (await rows(game))[1]!.id)).status).toBe(200);
  });
});

describe("what never joins", () => {
  it("Game Center, on either side and over the server too, and a merge leaves it behind", async () => {
    const game = await newGame();
    const never = [409, "game_center_not_joined"];
    const [center, ann] = [await enter(game, "game_center:ann"), await enter(game, "google:ann")];
    expect(why(await pub(game, "POST", "/sign-in/link-code", await proof(game, "game_center:ann")))).toEqual(never);
    expect(why(await join(game, "google:ann", "game_center:ann"))).toEqual(never);
    expect(why(await join(game, "google:ann", "game_center:new"))).toEqual(never);
    for (const [id, who] of [[ann.player, "game_center:ann"], [center.player, "google:ann"], [center.player, "steam:new"]] as const) expect(why(await serverJoin(game, id, who))).toEqual(never);
    await scored(game, "u_1", "best", 1);
    expect(why(await serverJoin(game, "u_1", "game_center:ann"))).toEqual(never);
    expect(await rows(game)).toEqual([]);
    expect((await server(game, "POST", `/players/${ann.player}/merge`, { guest: center.player, any: true })).status).toBe(200);
    expect((await enter(game, "google:ann")).player).toBe(ann.player);
    expect((await enter(game, "game_center:ann")).player).not.toBe(ann.player);
    expect(await rows(game)).toEqual([]);
  });

  it(`a sign-in that is one of several, and more than ${MOST_SIGN_INS}`, async () => {
    const game = await newGame();
    const ann = await enter(game, "google:ann");
    await enter(game, "google:bob");
    await join(game, "google:bob", "apple:bob");
    for (const who of ["google:bob", "apple:bob"]) {
      expect(why(await join(game, "google:ann", who, "account"))).toEqual([409, "sign_in_linked"]);
      expect(why(await serverJoin(game, ann.player, who, { keep: "player" }))).toEqual([409, "sign_in_linked"]);
    }
    for (let i = 1; i < MOST_SIGN_INS; i++) expect((await join(game, "google:ann", `play_games:ann-${i}`)).status).toBe(200);
    expect(why(await join(game, "google:ann", "steam:ann"))).toEqual([409, "too_many_sign_ins"]);
    // One that is there already joins again without a change.
    expect((await join(game, "google:ann", "play_games:ann-1")).body).toMatchObject({ merged: false, player: ann.player });
    expect(await rows(game)).toHaveLength(MOST_SIGN_INS + 2);
  });
});

describe("taking a sign-in away", () => {
  const joined = async () => {
    const game = await newGame();
    const ann = await enter(game, "google:ann");
    const { body } = await join(game, "google:ann", "apple:ann");
    return { game, ann, apple: body.sign_ins[1].id as string, other: body as Player };
  };

  it("is for an older one, at once, and never for a newer one, also after 400 days", async () => {
    const { game, ann, apple } = await joined();
    expect(why(await unlink(game, "apple:ann", ann.player))).toEqual([409, "sign_in_too_new"]);
    expect((await server(game, "POST", "/clock", { forward_minutes: 24 * 60 * 200 })).status).toBe(200);
    await inside(game, (store) => store.all("UPDATE joined_sign_in SET added = added - ?", 400 * DAY));
    expect(why(await unlink(game, "apple:ann", ann.player))).toEqual([409, "sign_in_too_new"]);
    expect(why(await unlink(game, "apple:ann", "newer"))).toEqual([404, "unknown_sign_in"]); // There is none.
    expect(why(await unlink(game, "google:ann", `pl_${"x".repeat(32)}`))).toEqual([404, "unknown_sign_in"]);
    expect(why(await unlink(game, "google:eve", apple))).toEqual([404, "unknown_sign_in"]);
    expect(await rows(game)).toHaveLength(2);
    const { status, body, headers } = await unlink(game, "google:ann", apple);
    expect([status, headers.get("Cache-Control")]).toEqual([200, "no-store"]);
    expect(body).toMatchObject({ player: ann.player, sign_ins: [{ id: ann.player }] });
    expect(await opens(game, body.secret)).toBe(200);
    // Who comes with the one that is gone is a new player.
    expect((await enter(game, "apple:ann")).player).toBe(apple);
    expect((await enter(game, "google:ann")).player).toBe(ann.player);
  });

  it("stops every older secret, player token, move code and code to join, also of a test app whose clock moved", async () => {
    const { game, ann, apple, other } = await joined();
    expect((await server(game, "POST", "/clock", { forward_minutes: 90 })).status).toBe(200);
    const ofGame = (await pub(game, "POST", "/player-tokens", {}, other.secret)).body.token as string;
    const ofServer = (await server(game, "POST", "/player-tokens", { player: ann.player, minutes: 1440 })).body.token as string;
    const move = (await pub(game, "POST", "/move-code", {}, other.secret)).body.code as string;
    const recovery = (await server(game, "POST", `/players/${ann.player}/move-code`, { kind: "recovery" })).body.code as string;
    const code = await codeOf(game, "apple:ann");
    const reads = ["/progress", "/boards/best/view"];
    for (const token of [ofGame, ofServer]) for (const path of reads) expect((await pub(game, "GET", path, undefined, token)).status).toBe(200);

    const { secret } = (await unlink(game, "google:ann", apple)).body;
    for (const old of [ann.secret, other.secret]) expect(await opens(game, old)).toBe(401);
    for (const token of [ofGame, ofServer]) for (const path of reads) expect(why(await pub(game, "GET", path, undefined, token))).toEqual([401, "bad_player_token"]);
    expect((await pub(game, "POST", "/moves", { code: move })).body.error).toBe("wrong_move_code");
    expect((await link(game, "steam:eve", code)).body.error).toBe("wrong_link_code");
    expect((await server(game, "POST", "/move-code", { code: recovery })).body.error).toBe("wrong_move_code"); // The server may have given it to the stranger.
    // What is made after it works.
    const { token } = (await pub(game, "POST", "/player-tokens", {}, secret)).body;
    expect((await pub(game, "GET", "/progress", undefined, token)).status).toBe(200);
  });

  it("takes all newer ones at once, so that no second sign-in of a stranger brings the first one back", async () => {
    for (const by of ["game", "server"] as const) {
      const game = await newGame();
      const ann = await enter(game, "google:ann");
      await join(game, "google:ann", "steam:eve");
      const { body } = await join(game, "steam:eve", "apple:eve");
      const code = await codeOf(game, "apple:eve");
      const [, steam] = body.sign_ins as { id: string }[];
      if (by === "game") expect((await unlink(game, "google:ann", "newer")).body).toMatchObject({ player: ann.player, sign_ins: [{ provider: "google" }] });
      else {
        expect((await server(game, "DELETE", `/players/${ann.player}/sign-ins/${steam!.id}?newer=yes`)).body.error).toBe("bad_request");
        expect(why(await server(game, "DELETE", `/players/${ann.player}/sign-ins/${ann.player}?newer=true`))).toEqual([409, "only_sign_in"]);
        expect((await server(game, "DELETE", `/players/${ann.player}/sign-ins/${steam!.id}?newer=true`)).body).toMatchObject({ removed: 2, sign_ins: [{ provider: "google" }] });
      }
      expect(why(await link(game, "steam:eve", code))).toEqual([404, "wrong_link_code"]);
      for (const who of ["steam:eve", "apple:eve"]) expect((await enter(game, who)).player).not.toBe(ann.player);
      expect((await enter(game, "google:ann")).player).toBe(ann.player);
    }
  });

  it("lets a player leave the account of somebody else, without a secret for it, and never the only one", async () => {
    const game = await newGame();
    const [eve, vic] = [await enter(game, "steam:eve"), await enter(game, "google:vic")];
    await scored(game, vic.player, "total", 1000);
    const { body } = await join(game, "steam:eve", "google:vic", "this");
    expect(body.player).toBe(eve.player);
    const own = (await rows(game))[1]!.id;
    expect(why(await unlink(game, "google:vic", eve.player))).toEqual([409, "sign_in_too_new"]);
    const left = await unlink(game, "google:vic", own);
    expect([left.status, left.body]).toEqual([200, { left: true }]);
    expect(await opens(game, body.secret)).toBe(401);
    const back = await enter(game, "google:vic");
    expect(back.player).not.toBe(eve.player);
    expect(await scoreOf(game, eve.player, "total")).toEqual([1000]); // The progress stays, as the warning says.
    expect(why(await unlink(game, "steam:eve", eve.player))).toEqual([409, "only_sign_in"]);
    expect(why(await unlink(game, "google:vic", back.player))).toEqual([409, "only_sign_in"]);
  });

  it("takes the passkeys that came with a stranger or were made since, and keeps the older ones", async () => {
    const site = { site: "https://game.example" };
    const passkey = async (game: Game, player: string) => {
      const device = authenticator();
      const { options } = (await server(game, "POST", `/players/${player}/passkey-options`, site)).body;
      expect((await server(game, "POST", `/players/${player}/passkeys`, { credential: device.create(options) })).status).toBe(200);
      return device;
    };
    const opensWith = async (game: Game, device: ReturnType<typeof authenticator>) => (await server(game, "POST", "/passkeys", { credential: device.get((await server(game, "POST", "/passkey-options", site)).body.options) })).body;
    for (const by of ["game", "server"] as const) {
      const game = await newGame();
      const [ann, eve] = [await enter(game, "google:ann"), await enter(game, "steam:eve")];
      const mine = await passkey(game, ann.player);
      const theirs = await passkey(game, eve.player);
      await new Promise((done) => setTimeout(done, 5));
      const steam = (await join(game, "google:ann", "steam:eve")).body.sign_ins[1].id;
      expect(await opensWith(game, theirs)).toEqual({ player: ann.player });
      const later = await passkey(game, ann.player);
      const { options } = (await server(game, "POST", `/players/${ann.player}/passkey-options`, site)).body;
      expect((by === "game" ? await unlink(game, "google:ann", steam) : await server(game, "DELETE", `/players/${ann.player}/sign-ins/${steam}`)).status).toBe(200);
      for (const gone of [theirs, later]) expect((await opensWith(game, gone)).error).toBe("wrong_passkey");
      expect(await opensWith(game, mine)).toEqual({ player: ann.player });
      // Options that were asked for while the stranger was there save none.
      expect((await server(game, "POST", `/players/${ann.player}/passkeys`, { credential: authenticator().create(options) })).body.error).toBe("wrong_passkey");
    }
  });

  it("has a count of its own, so a flood of sign-ins does not stop it", async () => {
    const { game, apple } = await joined();
    const sent = await proof(game, "google:ann");
    const real = env.LIMIT_PUBLIC.limit.bind(env.LIMIT_PUBLIC);
    vi.spyOn(env.LIMIT_PUBLIC, "limit").mockImplementation(async (one) => (one.key === `${game.app.id} sign-in` ? { success: false } : real(one)));
    expect((await pub(game, "POST", "/sign-in/link-code", await proof(game, "google:ann"))).body.error).toBe("slow_down");
    expect((await pub(game, "POST", "/sign-in/unlink", { ...sent, remove: apple })).status).toBe(200);
  });

  it("can take the one that the id came from, and who comes back with it is somebody new", async () => {
    const { game, ann, apple } = await joined();
    await scored(game, ann.player, "best", 50);
    const { body } = await server(game, "DELETE", `/players/${ann.player}/sign-ins/${ann.player}`);
    expect(body).toEqual({ removed: 1, sign_ins: [{ id: apple, provider: "apple", added_at: expect.any(String) }] });
    const back = await enter(game, "google:ann");
    expect(back.player).toMatch(/^pl_[\w-]{32}$/);
    expect(back.player).not.toBe(ann.player);
    expect((await enter(game, "google:ann")).player).toBe(back.player); // And stays that one.
    expect(await scoreOf(game, back.player, "best")).toEqual([]);
    expect((await enter(game, "apple:ann")).player).toBe(ann.player);
    // It can be joined again, and then it is the newer one.
    expect((await join(game, "apple:ann", "google:ann")).body.player).toBe(ann.player);
    expect(why(await unlink(game, "google:ann", apple))).toEqual([409, "sign_in_too_new"]);
  });

  it("the server takes any, says what is left, and keeps the last way in", async () => {
    const { game, ann, apple } = await joined();
    const at = (id: string) => `/players/${ann.player}/sign-ins/${id}`;
    expect((await server(game, "DELETE", at(`pl_${"x".repeat(32)}`))).body).toMatchObject({ removed: 0, sign_ins: [{}, {}] });
    expect((await server(game, "DELETE", at(apple))).body.removed).toBe(1);
    expect(await opens(game, ann.secret)).toBe(401);
    expect(why(await server(game, "DELETE", at(ann.player)))).toEqual([409, "only_sign_in"]);
    for (const kind of ["send", "read"] as const) {
      const small = await secretFor(actorOf(game.workspace), game.app, kind);
      expect((await send(at(ann.player), "DELETE", undefined, small)).body.error).toBe(`key_only_${kind}s`);
      expect((await send(`/players/${ann.player}/sign-ins`, "POST", await proof(game, "steam:ann"), small)).body.error).toBe(`key_only_${kind}s`);
    }
  });

  it("passes a closed app and full limits, where a join does not", async () => {
    const { game, ann, apple } = await joined();
    const [taking, joining] = [await proof(game, "google:ann"), await proof(game, "google:ann")];
    await limitRows(game.app.id, 0);
    expect((await pub(game, "POST", "/sign-in/link-code", joining)).body.error).toBe("over_budget");
    expect((await pub(game, "POST", "/sign-in/unlink", { ...taking, remove: apple })).status).toBe(200);
    await limitRows(game.app.id, 1e9);
    const again = (await join(game, "google:ann", "apple:ann")).body.sign_ins[1].id;
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(game.app.id).run();
    expect((await pub(game, "POST", "/sign-in/link-code", joining)).body.error).toBe("suspended");
    expect((await serverJoin(game, ann.player, "steam:ann")).body.error).toBe("suspended");
    expect((await unlink(game, "google:ann", again)).status).toBe(200);
  });

  it("is not stopped by the shares of games, and joins are", async () => {
    const { game, apple } = await joined();
    await inside(game, (store) => store.change(store.now(), () => store.all("UPDATE usage_day SET open_calls = 1000000000")));
    expect(why(await pub(game, "POST", "/sign-in/link-code", await proof(game, "google:ann")))).toEqual([429, "games_share_used"]);
    expect((await unlink(game, "google:ann", apple)).status).toBe(200);
  });
});

describe("the developer's server", () => {
  it("joins a sign-in to a player with its own id, whom only the server opens then", async () => {
    const game = await newGame();
    await scored(game, "u_1", "total", 10);
    await scored(game, (await enter(game, "google:ann")).player, "total", 4);
    expect(why(await serverJoin(game, "u_1", "google:ann"))).toEqual([409, "both_have_totals"]);
    expect((await serverJoin(game, "u_1", "google:ann", { add: true })).body).toEqual({ player: "u_1", merged: true, sign_ins: [{ id: expect.stringMatching(/^pl_/), provider: "google", added_at: expect.any(String) }] });
    expect(await scoreOf(game, "u_1", "total")).toEqual([14]);
    for (const path of ["", "/link-code", "/unlink"]) {
      const refused = await pub(game, "POST", `/sign-in${path}`, { ...(await proof(game, "google:ann")), ...(path === "/unlink" && { remove: `pl_${"x".repeat(32)}` }) });
      expect(why(refused)).toEqual([409, "sign_in_on_server"]);
      expect(JSON.stringify(refused.body)).not.toContain("u_1");
    }
    expect((await server(game, "POST", "/sign-in", await proof(game, "google:ann"))).body).toEqual({ player: "u_1", sign_ins: [expect.objectContaining({ provider: "google" })] });
    // No progress answer of the public names the developer's id either.
    const { token } = (await server(game, "POST", "/player-tokens", { player: "u_1" })).body;
    const { body } = await pub(game, "GET", "/progress", undefined, token);
    expect(body.sign_ins).toEqual([{ provider: "google", added_at: expect.any(String), new: true }]);
    expect(JSON.stringify(body)).not.toMatch(/u_1|pl_/);
    // The last one can go, because this player has another way in. The token stops with it.
    const id = (await rows(game))[0]!.id;
    expect((await server(game, "DELETE", `/players/u_1/sign-ins/${id}`)).body).toEqual({ removed: 1, sign_ins: [] });
    expect((await pub(game, "GET", "/progress", undefined, token)).status).toBe(401);
    expect((await enter(game, "google:ann")).player).toBe(id);
  });

  it("makes a guest of a game a player who signed in, and ends the guest's old secret", async () => {
    const game = await newGame();
    const guest = (await pub(game, "POST", "/players", {})).body as Player;
    expect((await pub(game, "PUT", "/saves/main", { base: 0, data: "x".repeat(100) }, guest.secret)).status).toBe(200);
    expect((await serverJoin(game, guest.player, "google:ann")).status).toBe(200);
    expect(await inside(game, (store) => store.all("SELECT device, guest FROM player"))).toEqual([{ device: 2, guest: 0 }]);
    expect(await inside(game, (store) => store.all("SELECT saves_guest_bytes AS bytes FROM meta"))).toEqual([{ bytes: 0 }]);
    expect(await opens(game, guest.secret)).toBe(401);
    const ann = await enter(game, "google:ann");
    expect(ann.player).toBe(guest.player);
    expect((await pub(game, "GET", "/saves/main", undefined, ann.secret)).body.data).toHaveLength(100);
  });

  it("moves sign-ins with a merge of any two players", async () => {
    const game = await newGame();
    const [ann, bob] = [await enter(game, "google:ann"), await enter(game, "apple:bob")];
    await join(game, "apple:bob", "steam:bob");
    expect((await server(game, "POST", `/players/${ann.player}/merge`, { guest: bob.player, any: true })).status).toBe(200);
    for (const who of ["google:ann", "apple:bob", "steam:bob"]) expect((await enter(game, who)).player).toBe(ann.player);
    expect((await rows(game)).map(({ provider }) => provider)).toEqual(["google", "apple", "steam"]);
  });
});

describe("a deletion", () => {
  it("names the joined sign-ins once, over the server, in the game and in the webhook, and leaves no row", async () => {
    const game = await newGame();
    const posted: string[] = [];
    vi.mocked(fetch).mockImplementation(async (_, init) => (posted.push(String(init?.body)), new Response(null, { status: 200 })));
    expect((await server(game, "POST", "/webhooks", { url: "https://hook.example/in", events: ["player.deleted"] })).status).toBe(200);
    for (const by of ["server", "game"] as const) {
      const ann = await enter(game, "google:ann");
      const { body } = await join(game, "google:ann", "apple:ann");
      const ids = body.sign_ins.map(({ id }: { id: string }) => id);
      const gone = by === "server" ? await server(game, "DELETE", `/players/${ann.player}?occurred_at=${new Date().toISOString()}`) : await pub(game, "DELETE", "/player", undefined, body.secret);
      expect(gone.body).toMatchObject({ deleted: true, sign_ins: ids });
      expect(await rows(game)).toEqual([]);
      expect(await players(game)).toEqual([]);
      await runDurableObjectAlarm(appObject(env, game.app));
      await vi.waitFor(() => expect(posted.some((text) => text.includes("player.deleted") && ids.every((id: string) => text.includes(id)) && text.includes(by === "server" ? "developer" : '"player"'))).toBe(true));
      if (by === "server") expect((await server(game, "DELETE", `/players/${ann.player}?occurred_at=${new Date().toISOString()}`)).body).not.toHaveProperty("sign_ins");
      // Each comes back as a player of its own.
      const [one, two] = [await enter(game, "google:ann"), await enter(game, "apple:ann")];
      expect(one.player).not.toBe(two.player);
      for (const { player } of [one, two]) await server(game, "DELETE", `/players/${player}?occurred_at=${new Date().toISOString()}`);
    }
    // One who was quiet for too long too: the ids are told only then.
    const quiet = await enter(game, "google:ann");
    const ids = (await join(game, "google:ann", "apple:ann")).body.sign_ins.map(({ id }: { id: string }) => id);
    const told = await inside(game, (store) => {
      while (clean(store, store.now() + 800 * DAY));
      return store.all<{ body: string }>("SELECT * FROM outbox").map((row) => JSON.stringify(row)).filter((text) => text.includes("inactive"));
    });
    expect(await players(game)).not.toContain(quiet.player);
    expect(told).toHaveLength(1);
    for (const id of ids) expect(told[0]).toContain(id);
    // A player with one sign-in has nothing to name.
    const { player } = await enter(game, "google:bob");
    expect((await server(game, "DELETE", `/players/${player}?occurred_at=${new Date().toISOString()}`)).body).not.toHaveProperty("sign_ins");
  });
});

describe("a restore", () => {
  const all = (game: Game) =>
    inside(game, (store) => {
      const lines: string[] = [];
      for (let next: string | null = null; ; ) {
        const piece: { lines: string[]; next: string | null } = exportPart(store, next);
        lines.push(...piece.lines);
        if ((next = piece.next) === null) return lines;
      }
    });
  const reload = (copy: string[], now: string[]) => {
    const rules = restoreRules();
    now.forEach((line) => rules.see(line));
    return [...copy.flatMap((line) => rules.load(line)), ...rules.left()];
  };
  const load = (game: Game, lines: string[]) =>
    inside(game, (store) => {
      store.change(store.now(), () => ["entry", "player", "joined_sign_in"].forEach((table) => store.all(`DELETE FROM ${table}`)));
      restorePart(store, lines.filter((line) => line.startsWith('{"player":')), store.now());
    });

  it("keeps today's sign-ins and the later end of secrets, at the second try too, and the copy's for an empty app", async () => {
    const game = await newGame();
    const [ann, bob] = [await enter(game, "google:ann"), await enter(game, "google:bob")];
    for (const who of ["ann", "bob"]) expect((await join(game, `google:${who}`, `apple:${who}`)).status).toBe(200);
    const copy = await all(game);
    const stranger = (await rows(game)).filter(({ provider }) => provider === "apple");
    expect(copy.find((line) => line.startsWith(`{"player":"${ann.player}"`))).toContain('"sign_ins":[');
    // Since the copy: ann took one away, and bob joined one more.
    expect((await unlink(game, "google:ann", stranger[0]!.id)).status).toBe(200);
    expect((await join(game, "google:bob", "steam:bob")).status).toBe(200);
    const today = await rows(game);
    const now = await all(game);
    const first = reload(copy, now);
    for (const lines of [first, reload(copy, first), reload(copy, now)]) {
      await load(game, lines);
      expect((await rows(game)).map(({ id, provider, added }) => ({ id, provider, added }))).toEqual(today.map(({ id, provider, added }) => ({ id, provider, added })));
      expect(await opens(game, ann.secret)).toBe(401);
      expect(await opens(game, bob.secret)).toBe(200);
      expect((await enter(game, "google:ann")).player).toBe(ann.player);
      expect((await enter(game, "steam:bob")).player).toBe(bob.player);
    }
    await load(game, reload(copy, []));
    expect((await rows(game)).map(({ id }) => id).sort()).toEqual([ann.player, bob.player, ...stranger.map(({ id }) => id)].sort());
  });
});

describe("a restore of the whole app", () => {
  it("that stopped after it emptied the app gives back today's sign-ins at the second try, and nothing that was ended", async () => {
    const game = await newGame();
    const [ann, bob] = [await enter(game, "google:ann"), await enter(game, "google:bob")];
    const eve = (await join(game, "google:ann", "apple:eve")).body as Player;
    // A passkey that the copy has and that goes with the stranger.
    await inside(game, (store) => store.change(store.now(), () => store.all("INSERT INTO passkey (id, player, domain, key, created, handle) SELECT 'AAAA', number, 'game.example', 'BBBB', ?, handle FROM player WHERE external_id = ?", store.now() + 1000, ann.player)));
    const day = new Date().toISOString().slice(0, 10);
    const { lines } = await appObject(env, game.app).exportPart(null);
    expect(lines.join("")).toContain('"passkeys":[');
    await env.BACKUPS.put(`apps/${game.app.id}/${day}.jsonl`, lines.join("\n"));
    expect((await unlink(game, "google:ann", "newer")).status).toBe(200);
    await join(game, "google:bob", "steam:bob");
    const today = (await rows(game)).map(({ id }) => id);

    const load = AppObject.prototype.restorePart;
    const stops = vi.spyOn(AppObject.prototype, "restorePart").mockImplementationOnce(async () => {
      throw new Error("made up");
    });
    const app = (await appNow(game.app.id)) as App;
    await expect(restoreApp(env, app, day)).rejects.toThrow("made up");
    stops.mockRestore();
    expect(AppObject.prototype.restorePart).toBe(load);
    expect(await rows(game)).toEqual([]); // It was emptied.
    await restoreApp(env, app, day);
    expect((await rows(game)).map(({ id }) => id).sort()).toEqual(today.sort());
    expect(await inside(game, (store) => store.all("SELECT id FROM passkey"))).toEqual([]);
    for (const secret of [ann.secret, eve.secret]) expect(await opens(game, secret)).toBe(401);
    expect(await opens(game, bob.secret)).toBe(200);
    expect((await enter(game, "apple:eve")).player).not.toBe(ann.player);
    expect((await enter(game, "steam:bob")).player).toBe(bob.player);
  });

  it("makes nobody a guest again who got a sign-in since the copy", async () => {
    const game = await newGame();
    expect((await server(game, "POST", "/events", { player: "u_1", guest: true, occurred_at: new Date().toISOString(), scores: [{ board: "best", score: 1 }] })).status).toBe(200);
    const day = new Date().toISOString().slice(0, 10);
    await env.BACKUPS.put(`apps/${game.app.id}/${day}.jsonl`, (await appObject(env, game.app).exportPart(null)).lines.join("\n"));
    expect((await serverJoin(game, "u_1", "google:ann")).status).toBe(200);
    await restoreApp(env, (await appNow(game.app.id)) as App, day);
    expect(await inside(game, (store) => store.all("SELECT device, guest FROM player"))).toEqual([{ device: 0, guest: 0 }]);
    await scored(game, "u_2", "best", 2);
    expect((await server(game, "POST", "/players/u_2/merge", { guest: "u_1" })).body.error).toBe("not_a_guest");
    expect((await server(game, "POST", "/sign-in", await proof(game, "google:ann"))).body.player).toBe("u_1");
  });
});

describe("what it costs and what it tells", () => {
  it("reads and writes nothing more in an app where nobody joined", async () => {
    const game = await newGame();
    const ann = await enter(game, "google:ann");
    await scored(game, ann.player, "best", 1);
    const counted = await inside(game, (store) => {
      const seen: string[] = [];
      const real = store.all.bind(store);
      vi.spyOn(store, "all").mockImplementation((sql, ...values) => {
        const before = store.rowsRead;
        const found = real(sql, ...values);
        if (/\bjoined_sign_in\b/.test(sql) && store.rowsRead > before) seen.push(sql); // Also a read that finds nothing can count.
        return found as never;
      });
      return seen;
    });
    await scored(game, ann.player, "best", 2);
    await enter(game, "google:ann");
    expect(counted).toEqual([]);
  });

  it("writes no id, code, nonce, token or secret into a log", async () => {
    const game = await newGame();
    const ann = await enter(game, "google:ann");
    const code = await codeOf(game, "google:ann");
    const sent = await proof(game, "apple:ann");
    const { body } = await pub(game, "POST", "/sign-in/link", { ...sent, code });
    await link(game, "steam:ann", code);
    await unlink(game, "google:ann", body.sign_ins[1].id);
    await server(game, "DELETE", `/players/${ann.player}/sign-ins/${ann.player}`);
    const text = logged.join("\n");
    for (const secret of [ann.player, ann.secret, code, sent.nonce, sent.token, body.sign_ins[1].id, body.secret]) expect(text).not.toContain(secret);
  });
});

describe("the code of the guide", () => {
  it("joins two devices, shows the choice and takes a sign-in away", async () => {
    const game = await newGame();
    const js = [...guide("sign_in", SITE).matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code!);
    const more = js.find((code) => code.includes("codeToJoin"))!;
    let ip = 0;
    const device = () =>
      new Function("fetch", `${js[0]!.replace("PUBLIC_KEY", game.key)}\n${more}\nreturn { newNonce, enter, codeToJoin, joinAccount, removeSignIn, now: () => state };`)((url: string, init: RequestInit) => worker(url, { ...init, headers: { ...init.headers, "CF-Connecting-IP": `10.7.0.${++ip}` } }));
    const [one, two] = [device(), device()];
    const ann = await one.enter("google", await one.newNonce("google"), "test:ann");
    const other = await two.enter("apple", await two.newNonce("apple"), "test:ann");
    for (const { player } of [ann, other]) await scored(game, player, "total", 5);
    const { code } = await one.codeToJoin("google", await one.newNonce("google"), "test:ann");
    expect((await two.joinAccount("apple", await two.newNonce("apple"), "test:ann", code)).error).toBe("both_have_progress");
    expect(two.now().player).toBe(other.player);
    const said = await two.joinAccount("apple", await two.newNonce("apple"), "test:ann", code, "account");
    expect(two.now()).toMatchObject({ player: ann.player, secret: said.secret });
    const left = await one.removeSignIn("google", await one.newNonce("google"), "test:ann", said.sign_ins[1].id);
    expect(left.sign_ins).toHaveLength(1);
    expect(await opens(game, one.now().secret)).toBe(200);
    expect(await opens(game, two.now().secret)).toBe(401);
  });

  it("warns beside the code, and names no tool that joins", () => {
    const text = guide("sign_in", SITE);
    expect(text).toMatch(/Beside the code: “[^”]*Never give it to anyone/);
    // And beside the field, because the code of a stranger takes the player's progress into the stranger's account.
    expect(text).toMatch(/Beside the field[^“]*“Only type a code from your own device\. Your progress moves into the account/);
    expect(text).toContain("game_center_not_joined");
  });
});
