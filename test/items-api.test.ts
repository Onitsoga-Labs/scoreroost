import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppObject, appObject } from "../worker/app-object";
import { PART_SHARES } from "../worker/app-object/made";
import type { Actor } from "../worker/apps";
import { ITEMS_SETUP } from "../worker/guide";
import { sealGuest, sealPlayer, sealSignedIn } from "../worker/public-keys";
import { REASONS } from "../worker/reasons";
import { Agent, Person, SITE, api, countingLimit, liveApp, madeStudio, secretFor, worker } from "./agent";

/* Items and gift codes through the whole Worker: the calls of a server, of a game, of the pages and of an agent. The engine is in items.test.ts and gift-codes.test.ts, and each refusal in reference.test.ts. */

afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));

type Game = Awaited<ReturnType<typeof liveApp>> & { actor: Actor };
let studios = 0;
async function newGame(setup: object = ITEMS_SETUP, workspace = `items-api-${++studios}`): Promise<Game> {
  await madeStudio(workspace);
  const actor: Actor = { user: `owner of ${workspace}`, workspace, role: "owner" };
  const game = { ...(await liveApp(actor)), actor };
  expect((await server(game, "POST", "/setup", setup)).body.saved).toBe(true);
  return game;
}
let address = 0;
const call = async (path: string, method: string, body?: unknown, secret?: string | null, key = randomBytes(9).toString("hex")) => {
  const headers = { "Content-Type": "application/json", "CF-Connecting-IP": `203.0.113.${++address % 250}`, "Idempotency-Key": key, ...(secret && { Authorization: `Bearer ${secret}` }) };
  const res = await worker(`${SITE}/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, body: (text ? JSON.parse(text) : null) as any };
};
const server = ({ secret }: Pick<Game, "secret">, method: string, path: string, body?: unknown, key?: string) => call(path, method, body, secret, key);
const game = ({ key }: Pick<Game, "key">, secret: string | null, method: string, path: string, body?: unknown, once?: string) => call(`/public/${key}${path}`, method, body, secret, once);
const event = async (one: Game, player: string, more: object = { actions: [{ name: "go" }] }) => expect((await server(one, "POST", "/events", { player, occurred_at: new Date().toISOString(), ...more })).status).toBe(200);
const coins = async (one: Game, player: string, amount: number) => expect((await server(one, "POST", `/players/${player}/points`, { currency: "coins", amount, reason: "start" })).status).toBe(200);
const inside = <T>({ app }: Game, run: (store: { all: (sql: string, ...values: any[]) => any[] }) => T) => runInDurableObject(appObject(env, app), ({ store }) => run(store as never));
/** What the game keeps after a sign-in with Google and the like, without a real one. */
async function signedIn(one: Game, player: string) {
  await event(one, player);
  const { handle } = await inside(one, (store) => store.all("UPDATE player SET device = 2 WHERE external_id = ? RETURNING handle", player)[0]);
  return sealSignedIn(one.app.id, { id: player, handle, until: Date.now() + 86_400_000 });
}
const owned = async (one: Game, player: string) => Object.fromEntries((await server(one, "GET", `/players/${player}/items`)).body.items.map((line: any) => [line.item, line.amount]));
const HAT = { item: "red-hat", amount: 1, price: { currency: "coins", amount: 200 } };
const ENDS = new Date(Date.now() + 30 * 86_400_000).toISOString();

describe("a whole game from the setup of the guide", () => {
  it("earns, buys, wears, uses and redeems, from start to end", async () => {
    const one = await newGame({ ...ITEMS_SETUP, boards: [{ key: "wins", title: "Wins", mode: "best", public: true }] });
    // The game: a player who signed in, and nobody else can pay for them.
    const secret = await signedIn(one, "ann");
    const shop = (await game(one, null, "GET", "/items")).body.items;
    expect(shop.map(({ key, price }: any) => [key, price.amount])).toEqual([["red-hat", 200], ["potion", 20], ["starter-pack", 250]]);
    expect((await game(one, secret, "POST", "/items/buy", HAT)).body.error).toBe("not_enough");

    // Ten bosses give 300 coins and 3 potions, once.
    await event(one, "ann", { actions: [{ name: "boss_beaten", amount: 10 }], scores: [{ board: "wins", score: 10 }] });
    expect(await owned(one, "ann")).toEqual({ potion: 3 });

    // A lost answer: the same press is sent again, and nobody pays twice.
    const press = "press-1";
    expect((await game(one, secret, "POST", "/items/buy", HAT, press)).body).toEqual({ duplicate: false, gave: [{ item: "red-hat", amount: 1 }], balance: 100 });
    expect((await game(one, secret, "POST", "/items/buy", HAT, press)).body).toEqual({ duplicate: true, balance: 100 });
    expect((await game(one, secret, "PUT", "/worn/hat", { item: "red-hat" })).body).toEqual({ worn: { hat: "red-hat" } });
    expect((await game(one, secret, "POST", "/items/use", { item: "potion", amount: 2 })).body).toEqual({ duplicate: false, item: "potion", amount: 1 });

    // Others see the hat on the board.
    expect((await game(one, null, "GET", "/boards/wins/top")).body.list[0]).toMatchObject({ score: 10, worn: { hat: "red-hat" } });

    // One code for all, and codes that work once.
    const launch = { title: "Launch gift", gives: [{ currency: "coins", amount: 100 }, { item: "potion", amount: 5 }], code: "LAUNCH-2027", most: 2, from: "signed_in", ends: ENDS };
    expect((await server(one, "PUT", "/gift-codes/launch", launch)).body.result).toBe("created");
    expect((await game(one, secret, "POST", "/redeem", { code: "launch 2027" })).body).toEqual({ duplicate: false, batch: "launch", title: "Launch gift", gave: launch.gives });
    expect((await game(one, secret, "POST", "/redeem", { code: "launch 2027" })).body.error).toBe("gift_code_had");
    expect((await server(one, "PUT", "/gift-codes/press", { title: "Press", gives: [{ item: "starter-pack", amount: 1 }], ends: ENDS })).status).toBe(200);
    const { codes } = (await server(one, "POST", "/gift-codes/press/codes", { count: 2 })).body as { codes: string[] };
    await event(one, "bob");
    expect((await server(one, "POST", "/players/bob/redeem", { code: codes[0] })).body.gave).toEqual([{ item: "red-hat", amount: 1 }, { item: "potion", amount: 5 }]);
    expect((await server(one, "POST", "/players/ann/redeem", { code: codes[0] })).body.error).toBe("wrong_gift_code");

    // What is there at the end, for the player and for the developer.
    const mine = (await game(one, secret, "GET", "/items/mine")).body.items;
    expect(mine.map(({ item, amount, worn }: any) => [item, amount, worn])).toEqual([["red-hat", 1, true], ["potion", 6, false]]);
    expect((await server(one, "GET", "/players/ann/items/log")).body.log.map(({ item, amount, why }: any) => [item, amount, why])).toEqual([["potion", 5, "code:launch"], ["potion", -2, "use"], ["red-hat", 1, "buy:red-hat"], ["potion", 3, "goal:ten-bosses"]]);
    expect((await server(one, "GET", "/gift-codes")).body.batches.map(({ key, used, left }: any) => [key, used, left])).toEqual([["press", 1, 1], ["launch", 1, 1]]);

    // The player goes, and so does what they owned.
    expect((await server(one, "DELETE", `/players/ann?occurred_at=${encodeURIComponent(new Date().toISOString())}`)).body.deleted).toBe(true);
    expect((await server(one, "GET", "/players/ann/items")).body.error).toBe("no_player");
    expect((await game(one, secret, "GET", "/items/mine")).body.error).toBe("bad_player_secret");
    expect(await inside(one, (store) => store.all("SELECT DISTINCT player FROM owned").length)).toBe(1);
  });
});

describe("the calls of a server", () => {
  it("take the app from the key: another app's key finds no player and no batch, and a key for one thing only does no more", async () => {
    const [one, other] = [await newGame(), await newGame()];
    await event(one, "ann");
    expect((await server(one, "POST", "/players/ann/items", { item: "potion", amount: 2, reason: "gift" })).status).toBe(200);
    expect((await server(one, "PUT", "/gift-codes/launch", { title: "L", gives: [{ item: "potion", amount: 1 }], code: "LAUNCH2027", most: 5, ends: ENDS })).status).toBe(200);
    for (const [method, path, body] of [
      ["GET", "/players/ann/items"],
      ["GET", "/players/ann/items/log"],
      ["POST", "/players/ann/items", { item: "potion", amount: -1, reason: "x" }],
      ["POST", "/players/ann/items/buy", HAT],
      ["POST", "/players/ann/items/use", { item: "potion" }],
      ["PUT", "/players/ann/worn/hat", { item: "red-hat" }],
      ["POST", "/players/ann/redeem", { code: "LAUNCH2027" }],
    ] as const) {
      expect((await server(other, method, path, body)).body.error, `${method} ${path}`).toBe("no_player");
      expect((await call(path, method, body, `sr_sk_${"A".repeat(43)}`)).status, `${method} ${path}`).toBe(401);
      expect((await call(path, method, body)).status, `${method} ${path}`).toBe(401);
    }
    expect((await server(other, "GET", "/gift-codes")).body).toEqual({ batches: [] });
    expect((await server(other, "POST", "/gift-codes/launch/codes", { count: 1 })).body.error).toBe("unknown_gift_codes");
    expect((await server(other, "DELETE", "/gift-codes/launch")).body).toEqual({ deleted: false });
    await event(other, "ann");
    expect((await server(other, "POST", "/players/ann/redeem", { code: "LAUNCH2027" })).body.error).toBe("wrong_gift_code");
    expect(await owned(one, "ann")).toEqual({ potion: 2 });

    const [sends, reads] = [await secretFor(one.actor, one.app, "send"), await secretFor(one.actor, one.app, "read")];
    expect((await call("/players/ann/items", "GET", undefined, reads)).status).toBe(200);
    expect((await call("/gift-codes", "GET", undefined, reads)).status).toBe(200);
    expect((await call("/players/ann/items", "POST", { item: "potion", amount: 1, reason: "x" }, reads)).body.error).toBe("key_only_reads");
    for (const [method, path] of [["POST", "/players/ann/items"], ["POST", "/players/ann/redeem"], ["POST", "/gift-codes/launch/codes"], ["GET", "/gift-codes"]] as const) expect((await call(path, method, method === "GET" ? undefined : {}, sends)).body.error, path).toBe("key_only_sends");
    // A public key and a player secret open none of them.
    for (const secret of [one.key, sealGuest(one.app.id, "ann")]) expect((await call("/players/ann/items", "GET", undefined, secret)).status).toBe(401);
  });

  it("say what to do in every refusal, and write a line in the trail for the batch but never for its code", async () => {
    const one = await newGame();
    const put = (body: object) => server(one, "PUT", "/gift-codes/launch", body);
    const batch = { title: "Launch", gives: [{ item: "potion", amount: 1 }], code: "SECRETCODE", most: 5, ends: ENDS };
    const said = [await put(batch), await put(batch), await put({ ...batch, title: "Later" })];
    expect(said.map(({ body }) => body.result)).toEqual(["created", "same", "changed"]);
    for (const answer of [...said, await server(one, "GET", "/gift-codes")]) expect(answer.text).not.toMatch(/SECRET/i);
    const once = await server(one, "PUT", "/gift-codes/once", { title: "Once", gives: [{ item: "potion", amount: 1 }], ends: ENDS });
    expect(once.body.batch).toMatchObject({ shared: false, made: 0, left: 0 });
    const made = await server(one, "POST", "/gift-codes/once/codes", { count: 3 }, "again");
    expect(made.body.codes).toHaveLength(3);
    expect((await server(one, "POST", "/gift-codes/once/codes", { count: 3 }, "again")).body.error).toBe("codes_shown");
    await server(one, "DELETE", "/gift-codes/once");
    // The trail merges the same line of a key.
    const lines = (await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND what LIKE 'gift_code%' ORDER BY rowid").bind(one.app.id).all<{ what: string }>()).results.map(({ what }) => what);
    expect(lines).toEqual(["gift_code.save launch", "gift_code.save once", "gift_code.make once", "gift_code.delete once"]);
    // The object keeps no code that anybody could read.
    const kept = await inside(one, (store) => JSON.stringify([store.all("SELECT * FROM code_batch"), store.all("SELECT * FROM code_once")]));
    for (const code of ["SECRETCODE", ...made.body.codes]) expect(kept.includes(code) || kept.includes(code.replaceAll("-", ""))).toBe(false);
    for (const reason of ["not_for_sale", "price_changed", "not_enough_items", "item_full", "not_worn_there", "unknown_item", "wrong_gift_code", "gift_code_had", "gift_code_tries", "gift_code_started", "gift_codes_full", "unknown_gift_codes", "codes_shown", "share_used"] as const) expect(REASONS[reason].length, reason).toBeGreaterThan(40);
  });

  it("answer duplicate for the same id, and refuse a body that does not fit", async () => {
    const one = await newGame();
    await event(one, "ann");
    await coins(one, "ann", 1000);
    const give = { item: "potion", amount: 2, reason: "gift" };
    expect((await server(one, "POST", "/players/ann/items", give, "a")).body).toEqual({ duplicate: false, item: "potion", amount: 2, changed: 2 });
    expect((await server(one, "POST", "/players/ann/items", give, "a")).body).toMatchObject({ duplicate: true, amount: 2 });
    for (const [path, body] of [
      ["/items", { ...give, amount: 0 }],
      ["/items", { ...give, reason: "Because Ann asked" }],
      ["/items/buy", { ...HAT, amount: 101 }],
      ["/items/buy", { item: "red-hat", amount: 1 }],
      ["/items/buy", { ...HAT, player: "bob" }],
      ["/items/use", { item: "potion", amount: -1 }],
      ["/redeem", { code: "A".repeat(81) }],
    ] as const) expect((await server(one, "POST", `/players/ann${path}`, body)).body.error, path).toBe("bad_request");
    expect((await server(one, "PUT", "/players/ann/worn/A%20HAT", { item: null })).body.error).toBe("bad_request");
    expect(await owned(one, "ann")).toEqual({ potion: 2 });
  });
});

describe("a whole outfit, and starter items without a server", () => {
  it("is set with one call of a server or a game, and a game takes its app from the key", async () => {
    const one = await newGame({ ...ITEMS_SETUP, item_use: { from: "everyone" }, items: [...ITEMS_SETUP.items, { key: "paint", title: "Paint", slots: ["car", "hat"] }] });
    const other = await newGame({ ...ITEMS_SETUP, item_use: { from: "everyone" } });
    // A shared code is how a game without a server hands out what everyone starts with.
    expect((await server(one, "PUT", "/gift-codes/start", { title: "Start", gives: [{ item: "paint", amount: 1 }], code: "STARTER-KIT", most: 1000, from: "everyone", ends: ENDS })).status).toBe(200);
    const { player, secret } = (await game(one, null, "POST", "/players", {})).body;
    expect((await game(one, secret, "POST", "/redeem", { code: "STARTER-KIT" }, "start")).body).toMatchObject({ gave: [{ item: "paint", amount: 1 }] });
    const worn = { hat: "paint", car: "paint" };
    expect((await game(one, secret, "PUT", "/worn", { worn })).body).toEqual({ worn });
    expect((await server(one, "PUT", `/players/${player}/worn`, { worn: { car: "paint" } })).body).toEqual({ worn: { car: "paint" } });
    expect((await server(one, "PUT", `/players/${player}/worn`, { worn: { car: "red-hat" } })).body).toMatchObject({ error: "not_worn_there", slot: "car" });
    for (const body of [{}, { worn: null }, { worn: { car: null } }, { worn: { "no slot": "paint" } }, { worn: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`s${i}`, "paint"])) }, { worn: {}, player }])
      expect((await server(one, "PUT", `/players/${player}/worn`, body)).body.error, JSON.stringify(body)).toBe("bad_request");
    // Another app has neither the player nor the secret.
    expect((await server(other, "PUT", `/players/${player}/worn`, { worn: {} })).status).toBe(404);
    expect((await game(other, secret, "PUT", "/worn", { worn: {} })).body.error).toBe("bad_player_secret");
  });
});

describe("the calls of a game", () => {
  const WRITES = [["POST", "/items/buy", HAT], ["POST", "/items/use", { item: "potion" }], ["PUT", "/worn/hat", { item: "red-hat" }], ["PUT", "/worn", { worn: { hat: "red-hat" } }]] as const;

  it("change nothing until the developer says who may, and let a guest take off what is worn", async () => {
    const one = await newGame({ ...ITEMS_SETUP, item_use: null });
    const { player, secret } = (await (async () => (await server(one, "POST", "/setup", { item_use: { from: "everyone" } }), await game(one, null, "POST", "/players", {})))()).body;
    await coins(one, player, 500);
    expect((await server(one, "POST", `/players/${player}/items`, { item: "red-hat", amount: 1, reason: "x" })).status).toBe(200);
    expect((await game(one, secret, "PUT", "/worn/hat", { item: "red-hat" })).status).toBe(200);
    for (const [item_use, error] of [[null, "server_only"], [{ from: "server" }, "server_only"], [{ from: "signed_in" }, "sign_in_first"]] as const) {
      expect((await server(one, "POST", "/setup", { item_use })).body.saved).toBe(true);
      for (const [method, path, body] of WRITES) expect((await game(one, secret, method, path, body)).body.error, `${error} ${path}`).toBe(error);
    }
    expect(await owned(one, player)).toEqual({ "red-hat": 1 });
    expect((await game(one, secret, "PUT", "/worn/hat", { item: null })).body).toEqual({ worn: {} });
    expect((await game(one, secret, "PUT", "/worn", { worn: {} })).body).toEqual({ worn: {} });
    // Reading is a right of whoever holds the secret, whatever the setting says.
    expect((await game(one, secret, "GET", "/items/mine")).body.items).toMatchObject([{ item: "red-hat", worn: false }]);
  });

  it("take the player from the secret, and no secret of another app, of nobody, or a player token", async () => {
    const [one, other] = [await newGame({ ...ITEMS_SETUP, item_use: { from: "everyone" } }), await newGame({ ...ITEMS_SETUP, item_use: { from: "everyone" } })];
    const [ann, theirs] = [await signedIn(one, "ann"), await signedIn(other, "ann")];
    await coins(one, "ann", 500);
    const { token } = sealPlayer(one.app.id, "ann", 10);
    for (const secret of [null, theirs, sealGuest(other.app.id, "ann"), `sr_ps_${"A".repeat(60)}`, one.secret, token])
      for (const [method, path, body] of [...WRITES, ["POST", "/redeem", { code: "ANYTHING" }] as const]) expect((await game(one, secret, method, path, body)).body.error, path).toBe("bad_player_secret");
    // The body names no player.
    expect((await game(one, ann, "POST", "/items/buy", { ...HAT, player: "bob" })).body.error).toBe("bad_request");
    expect(await owned(one, "ann")).toEqual({});
    expect((await game(one, theirs, "GET", "/items/mine")).body.error).toBe("bad_player_secret");
    expect((await game(one, null, "GET", "/items/mine")).body.error).toBe("bad_player_token");
  });

  it("give a page with a token what the player owns, and a token of nobody an empty list", async () => {
    const one = await newGame();
    await event(one, "ann");
    await server(one, "POST", "/players/ann/items", { item: "potion", amount: 4, reason: "x" });
    const tokenOf = async (player: string) => (await server(one, "POST", "/player-tokens", { player })).body.token as string;
    const mine = await game(one, await tokenOf("ann"), "GET", "/items/mine");
    expect(mine.body.items).toMatchObject([{ item: "potion", title: "Healing potion", amount: 4, worn: false, ends_at: null }]);
    expect(mine.headers.get("Cache-Control")).toContain("no-store");
    expect(mine.text).not.toMatch(/\bann\b/);
    expect((await game(one, await tokenOf("nobody"), "GET", "/items/mine")).body).toEqual({ items: [] });
  });

  it("list no item that is secret or off, but show it to the player who owns it", async () => {
    const one = await newGame({ ...ITEMS_SETUP, items: [...ITEMS_SETUP.items, { key: "cape", title: "Cape", slots: ["back"], secret: true }, { key: "old", title: "Old", stack: true, off: true }] });
    const open = await game(one, null, "GET", "/items");
    expect(open.body.items.map(({ key }: any) => key)).toEqual(["red-hat", "potion", "starter-pack"]);
    expect(open.text).not.toMatch(/secret|"off"/);
    expect((await server(one, "GET", "/items")).body.items.filter((item: any) => item.secret || item.off).map(({ key }: any) => key).sort()).toEqual(["cape", "old"]);
    const secret = await signedIn(one, "ann");
    await server(one, "POST", "/players/ann/items", { item: "cape", amount: 1, reason: "x" });
    expect((await game(one, secret, "GET", "/items/mine")).body.items).toMatchObject([{ item: "cape" }]);
  });

  it("stop at a full share, which leaves scores, a server and what works without rows alone", async () => {
    const one = await newGame({ ...ITEMS_SETUP, item_use: { from: "everyone" } });
    const member = await signedIn(one, "ann");
    await coins(one, "ann", 5000);
    await server(one, "POST", "/players/ann/items", { item: "potion", amount: 5, reason: "x" });
    await inside(one, (store) => store.all("UPDATE usage_day SET open_items = 1000000000"));
    const full = await game(one, member, "POST", "/items/use", { item: "potion" });
    expect([full.status, full.body.error]).toEqual([429, "share_used"]);
    expect(Number(full.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(PART_SHARES.items).toEqual({ guest: 10, player: 20, server: 50 });
    // Taking something off, reading and the server go on.
    expect((await game(one, member, "PUT", "/worn/hat", { item: null })).status).toBe(200);
    expect((await game(one, member, "PUT", "/worn", { worn: {} })).status).toBe(200);
    expect((await game(one, member, "GET", "/items/mine")).status).toBe(200);
    await event(one, "ann");
    expect((await server(one, "POST", "/players/ann/items/use", { item: "potion" })).body.amount).toBe(4);
  });

  it("lets one address try few codes in a minute, whichever player it says it is", async () => {
    const one = await newGame({ ...ITEMS_SETUP, item_use: { from: "everyone" } });
    const secrets = [];
    for (let i = 0; i < 3; i++) secrets.push((await game(one, null, "POST", "/players", {})).body.secret as string);
    countingLimit("LIMIT_OPEN", 2);
    const said = [];
    for (const secret of secrets) said.push((await worker(`${SITE}/v1/public/${one.key}/redeem`, { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.250", "Idempotency-Key": randomBytes(9).toString("hex"), Authorization: `Bearer ${secret}` }, body: '{"code":"NOTHING"}' })).status);
    expect(said).toEqual([404, 404, 429]);
  });
});

describe("the pages and an agent", () => {
  const people = [new Person("items-owner@example.test"), new Person("items-mate@example.test"), new Person("items-other@example.test")] as const;
  const page = api("/api/apps");
  let one: Game;
  beforeEach(async () => {
    for (const who of people) if (!who.cookies.size) await who.signIn();
    if (one) return;
    const [workspace] = (await page(people[0], "GET", "")).body.workspaces;
    const made = await page(people[0], "POST", "", { name: "Items on pages", workspace: workspace.id });
    expect(made.status).toBe(200);
    const { id } = made.body;
    const actor = { user: "x", workspace: workspace.id, role: "owner" } as Actor;
    const app = { ...(await env.DB.prepare("SELECT * FROM app WHERE id = ?").bind(id).first()), id, workspace: workspace.id } as unknown as Game["app"];
    one = { app, actor, secret: await secretFor(actor, app), key: "" };
    expect((await server(one, "POST", "/setup", { ...ITEMS_SETUP, item_use: null })).body.saved).toBe(true);
    await event(one, "ann");
  });
  const role = (name: string) => env.DB.prepare("INSERT INTO member SELECT ?, id, ?, ? FROM user WHERE email = ? ON CONFLICT DO UPDATE SET role = excluded.role").bind(one.actor.workspace, name, Date.now(), people[1].email).run();
  const batch = (from = "server") => ({ title: "Launch", gives: [{ item: "potion", amount: 1 }], code: "PAGECODE77", most: 5, from, ends: ENDS });
  const give = (n: number) => ({ player: "ann", key: `page-${n}`, item: "potion", amount: 2, reason: "support" });

  it("let a member change items and batches while only the server uses them, and nobody else", async () => {
    const [owner, mate, other] = people;
    const at = `/${one.app.id}`;
    await role("viewer");
    const counts = vi.spyOn(AppObject.prototype, "itemCounts"); // It reads every gift code, and the page of the items is read again and again.
    expect((await page(mate, "GET", `${at}/items`)).body).toMatchObject({ items_owned: 0, items: [{ key: "red-hat" }, { key: "potion" }, { key: "starter-pack" }] });
    expect(counts).not.toHaveBeenCalled();
    expect((await page(mate, "POST", `${at}/players/items/change`, give(1))).body.error).toBe("not_allowed");
    await role("member");
    expect((await page(mate, "POST", `${at}/players/items/change`, give(1))).body).toMatchObject({ duplicate: false, changed: 2 });
    expect((await page(mate, "POST", `${at}/players/items/change`, give(1))).body).toMatchObject({ duplicate: true, amount: 2 });
    expect((await page(mate, "POST", `${at}/players/items`, { player: "ann" })).body.items).toMatchObject([{ item: "potion", amount: 2 }]);
    expect((await page(mate, "POST", `${at}/players/items/log`, { player: "ann" })).body.log).toMatchObject([{ item: "potion", amount: 2, why: "call:support" }]);
    expect((await page(mate, "PUT", `${at}/gift-codes/launch`, batch())).body.result).toBe("created");
    expect((await page(mate, "POST", `${at}/gift-codes/launch/codes`, { count: 1, key: "k" })).body.error).toBe("not_allowed");
    expect((await page(mate, "PUT", `${at}/gift-codes/launch`, batch("everyone"))).body.error).toBe("not_allowed");
    expect((await page(mate, "DELETE", `${at}/gift-codes/launch`)).body.error).toBe("not_allowed");

    // Games may use them now: the same member may only look.
    expect((await page(owner, "PUT", `${at}/gift-codes/launch`, batch("everyone"))).body.result).toBe("changed");
    expect((await page(mate, "PUT", `${at}/gift-codes/launch`, batch())).body.error).toBe("not_allowed");
    expect((await page(owner, "POST", `${at}/setup`, { item_use: { from: "everyone" } })).body.saved).toBe(true);
    expect((await page(mate, "POST", `${at}/players/items/change`, give(2))).body.error).toBe("not_allowed");
    await role("admin");
    expect((await page(mate, "POST", `${at}/players/items/change`, give(2))).body.amount).toBe(4);
    expect((await page(mate, "PUT", `${at}/gift-codes/once`, { title: "Once", gives: [{ item: "potion", amount: 1 }], ends: ENDS })).status).toBe(200);
    const { codes } = (await page(mate, "POST", `${at}/gift-codes/once/codes`, { count: 2, key: "k" })).body;
    expect(codes).toHaveLength(2);
    const list = await page(mate, "GET", `${at}/gift-codes`);
    for (const code of ["PAGECODE77", ...codes]) expect(JSON.stringify(list.body)).not.toContain(code);
    expect((await page(other, "GET", `${at}/gift-codes`)).body.error).toBe("no_app");

    // Who has what: a count for each item, and the batches of one player.
    expect((await page(mate, "GET", `${at}/items/owners`)).body).toEqual({ owners: { potion: 1 } });
    expect((await page(mate, "GET", `${at}/setup`)).body.items).toEqual((await page(mate, "GET", `${at}/items`)).body.items);
    expect((await page(mate, "POST", `${at}/players/gift-codes`, { player: "ann" })).body).toEqual({ codes: [] });
    expect((await page(mate, "POST", `${at}/players/gift-codes`, { player: "nobody" })).body).toEqual({ codes: [] });
    for (const [method, path, body] of [["GET", "/items/owners"], ["POST", "/players/gift-codes", { player: "ann" }]] as const) expect((await page(other, method, `${at}${path}`, body)).body.error).toBe("no_app");
    expect((await page(other, "POST", `${at}/players/items`, { player: "ann" })).body.error).toBe("no_app");
  });

  it("tell an agent the settings and the numbers, and never a player or a code", async () => {
    const agent = new Agent();
    await agent.ask(people[0]);
    const { text, body } = await agent.use("get_status", { app: one.app.id });
    expect(body.items).toEqual(["red-hat", "potion", "starter-pack"]);
    expect([body.items_owned, body.gift_codes]).toEqual([1, { batches: 2, used: 0, left: 7 }]);
    const setup = await agent.use("get_setup", { app: one.app.id });
    expect(setup.body).toMatchObject({ item_use: { from: "everyone" }, items: [{ key: "red-hat" }, { key: "potion" }, { key: "starter-pack" }] });
    for (const said of [text, setup.text]) expect(said).not.toMatch(/PAGECODE77|"ann"/);
    // Every tool by its name: none gives an item or makes a code.
    expect((await agent.client!.listTools()).tools.map(({ name }) => name).filter((name) => /item|gift|code/.test(name))).toEqual(["gift_codes"]); // Batches only: test/agent-actions.test.ts holds that it shows no code.
    for (const topic of ["items", "gift_codes"]) expect((await agent.use("guide", { topic })).text).toContain("What it does not do");
  });

  it("show an agent the keys of a large catalog, and the settings of the items that it asks for", async () => {
    expect((await server(one, "POST", "/setup", { items: Array.from({ length: 98 }, (_, i) => ({ key: `thing-${i}`, title: `Thing ${i}` })) })).body.saved).toBe(true);
    const agent = new Agent();
    await agent.ask(people[0]);
    const all = (await agent.use("get_setup", { app: one.app.id })).body;
    expect([all.items.length, all.items[0]]).toEqual([101, "red-hat"]);
    expect((await agent.use("get_setup", { app: one.app.id, items: ["thing-7", "nope"] })).body.items).toMatchObject([{ key: "thing-7", title: "Thing 7" }]);
  });
});
